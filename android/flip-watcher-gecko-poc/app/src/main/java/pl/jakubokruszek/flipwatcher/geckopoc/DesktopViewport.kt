package pl.jakubokruszek.flipwatcher.geckopoc

import android.graphics.Bitmap
import android.view.InputDevice
import android.view.MotionEvent
import org.json.JSONObject
import org.mozilla.geckoview.GeckoView
import kotlin.math.*

/** Strict metadata only. No image URL, cookies, text or media IDs cross this boundary. */
object DesktopViewportProtocol {
    data class Tile(val postId:String,val slot:Int,val x:Double,val y:Double,val width:Double,val height:Double,val textPoster:Boolean=false)
    data class Request(val requestId:String,val action:String,val width:Double=0.0,val height:Double=0.0,val tiles:List<Tile> = emptyList(),val x:Double=0.0,val y:Double=0.0,val frameId:String?=null)
    fun parse(j:JSONObject,nonce:String,profile:Boolean=false):Request?=runCatching {
        val base=setOf("type","nonce","requestId","action")
        if(j.opt("type")!="desktopViewportRequest"||j.opt("nonce")!=nonce)return null
        val id=j.getString("requestId");if(java.util.UUID.fromString(id).toString()!=id)return null
        fun num(o:JSONObject,k:String,min:Double,max:Double):Double {val v=o.get(k);require(v is Number);val n=v.toDouble();require(n.isFinite()&&n in min..max);return n}
        when(j.getString("action")){
            "probe"->{if(j.keys().asSequence().toSet()!=base)return null;Request(id,"probe")}
            "commit","drop"->{if(j.keys().asSequence().toSet()!=base+"frameId")return null
                val frame=j.getString("frameId");if(java.util.UUID.fromString(frame).toString()!=frame)return null
                Request(id,j.getString("action"),frameId=frame)}
            "scroll"->{if(j.keys().asSequence().toSet()!=base+setOf("x","y"))return null
                Request(id,"scroll",x=num(j,"x",0.1,0.9),y=num(j,"y",0.1,0.9))}
            "photos"->{if(j.keys().asSequence().toSet()!=base+setOf("width","height","tiles"))return null
                val w=num(j,"width",100.0,10000.0);val h=num(j,"height",100.0,10000.0)
                val a=j.getJSONArray("tiles");if(a.length() !in 1..3)return null
                val seen=HashSet<String>();val tiles=(0 until a.length()).map{i->val t=a.getJSONObject(i)
                    val keys=t.keys().asSequence().toSet();val tileKeys=setOf("postId","slot","x","y","width","height")
                    if(keys!=tileKeys&&keys!=tileKeys+"textPoster"||t.has("textPoster")&&t.opt("textPoster") !is Boolean)return null
                    val post=t.getString("postId");if(!ProfileIdentity.postId(post,profile)||t.opt("slot") !is Int||t.getInt("slot") !in 0..2||!seen.add("$post:${t.getInt("slot")}"))return null
                    val x=num(t,"x",0.0,w);val y=num(t,"y",0.0,h);val tw=num(t,"width",60.0,w);val th=num(t,"height",if(t.optBoolean("textPoster",false))20.0 else 60.0,h)
                    if(x+tw>w+0.01||y+th>h+0.01)return null
                    Tile(post,t.getInt("slot"),x,y,tw,th,t.optBoolean("textPoster",false))
                };Request(id,"photos",w,h,tiles)
            }
            else->null
        }
    }.getOrNull()
}

/** Bounded RAM ownership. The private archive takes separate pixel copies before recycling. */
class DesktopThumbnails(private val maxPosts:Int=20,private val profile:Boolean=false,internal val capturesEnabled:Boolean=true) {
    init{require(maxPosts in setOf(20,50))}
    private val images=LinkedHashMap<String,MutableMap<Int,Bitmap>>()
    private val textSlots=HashSet<String>()
    private val ocr=LinkedHashMap<String,MutableMap<Int,Bitmap>>()
    internal val ocrBytes:Int get()=ocr.values.sumOf{m->m.values.sumOf{it.allocationByteCount}}
    fun rows(id:String):List<Bitmap> = images[id]?.toSortedMap()?.values?.toList()?:emptyList()
    internal fun uploadRows(id:String):List<Bitmap> = images[id]?.entries
        ?.sortedWith(compareBy<Map.Entry<Int,Bitmap>>{textSlots.contains("$id/${it.key}")}.thenBy{it.key})?.map{it.value}?:emptyList()
    fun ocrRows(id:String):List<Bitmap> = ocr[id]?.toSortedMap()?.values?.toList()?:emptyList()
    val count:Int get()=images.values.sumOf{it.size}
    fun put(id:String,slot:Int,image:Bitmap,ocrImage:Bitmap?=null,textPoster:Boolean=false):Boolean {
        if(slot !in 0..2||!ProfileIdentity.postId(id,profile)||image.isRecycled||image.width>192||image.height>144||!images.containsKey(id)&&images.size>=maxPosts){if(!image.isRecycled)image.recycle();ocrImage?.let{if(!it.isRecycled)it.recycle()};return false}
        val slots=images.getOrPut(id){linkedMapOf()};if(slots.containsKey(slot)){image.recycle();ocrImage?.let{if(!it.isRecycled)it.recycle()};return false};slots[slot]=image
        if(textPoster)textSlots.add("$id/$slot")
        ocrImage?.let{b->
            // Preserve one OCR crop per post before extra views of the same post.
            if(b!==image&&!b.isRecycled&&b.width in 1..1024&&b.height in 1..1024&&ocr[id].isNullOrEmpty()){
                while(ocr.values.sumOf{it.size}>=20||ocrBytes+b.allocationByteCount>24*1024*1024){
                    val extras=ocr.values.firstOrNull{it.size>1}?:break
                    val key=extras.keys.last();extras.remove(key)?.recycle()
                }
            }
            if(b!==image&&!b.isRecycled&&b.width in 1..1024&&b.height in 1..1024&&ocr.values.sumOf{it.size}<20&&ocrBytes+b.allocationByteCount<=24*1024*1024)ocr.getOrPut(id){linkedMapOf()}[slot]=b
            else if(b!==image&&!b.isRecycled)b.recycle()
        }
        return true
    }
    fun replacePostFrom(id:String,source:DesktopThumbnails):Boolean {
        if(source===this)return false
        val small=linkedMapOf<Int,Bitmap>();val large=linkedMapOf<Int,Bitmap>()
        try {
            source.images[id]?.forEach{(slot,b)->small[slot]=checkNotNull(b.copy(Bitmap.Config.ARGB_8888,false))}
            source.ocr[id]?.forEach{(slot,b)->large[slot]=checkNotNull(b.copy(Bitmap.Config.ARGB_8888,false))}
        } catch(_:Exception){(small.values+large.values).forEach{if(!it.isRecycled)it.recycle()};return false}
        if(small.isEmpty()){large.values.forEach{it.recycle()};return false}
        images.remove(id)?.values?.forEach{it.recycle()};ocr.remove(id)?.values?.forEach{it.recycle()};textSlots.removeAll{it.substringBefore('/')==id}
        for((slot,b) in small)put(id,slot,b,large.remove(slot),source.textSlots.contains("$id/$slot"))
        large.values.forEach{it.recycle()}
        return rows(id).isNotEmpty()
    }
    fun retain(ids:Set<String>){textSlots.removeAll{it.substringBefore('/') !in ids};for(map in listOf(images,ocr))for(id in map.keys.toList())if(id !in ids)map.remove(id)?.values?.forEach{it.recycle()}}
    fun clearOcr(){ocr.values.flatMap{it.values}.forEach{if(!it.isRecycled)it.recycle()};ocr.clear()}
    fun clear(){textSlots.clear();for(map in listOf(images,ocr)){map.values.flatMap{it.values}.forEach{if(!it.isRecycled)it.recycle()};map.clear()}}
    override fun toString()="DesktopThumbnails(redacted)"
}

interface WatcherViewport {
    val isShown:Boolean
    val width:Int
    val height:Int
    fun hasWindowFocus():Boolean
    fun onGenericMotionEvent(event:MotionEvent):Boolean
    fun capturePixels():org.mozilla.geckoview.GeckoResult<Bitmap>
}
private class VisibleWatcherViewport(private val view:GeckoView):WatcherViewport {
    override val isShown get()=view.isShown
    override val width get()=view.width
    override val height get()=view.height
    override fun hasWindowFocus()=view.hasWindowFocus()
    override fun onGenericMotionEvent(event:MotionEvent)=view.onGenericMotionEvent(event)
    override fun capturePixels()=view.capturePixels()
}

/** Official GeckoView wheel input and rendered-pixel crops, under the same live native gate. */
class DesktopViewportBridge(private val view:WatcherViewport,private val nonce:String,private val images:DesktopThumbnails,
                            private val live:()->Boolean,private val now:()->Long={android.os.SystemClock.elapsedRealtime()},private val background:Boolean=false,private val profile:Boolean=false,internal val capturesEnabled:Boolean=true) {
    constructor(view:GeckoView,nonce:String,images:DesktopThumbnails,live:()->Boolean):this(VisibleWatcherViewport(view),nonce,images,live)
    internal val captureCounts=IntArray(8) // attempts,inactive,aspect,frame,late,error,pending,committed; counts only
    private var closed=false;private var busy=false;private var captures=0;private var scrolls=0;private var lastScroll=Long.MIN_VALUE
    private val requests=HashSet<String>()
    private var pendingFrame:String?=null;private var pendingAt=0L
    private var pendingCrops:List<Triple<DesktopViewportProtocol.Tile,Bitmap,Bitmap?>> = emptyList()
    private fun discard(){pendingCrops.forEach{if(!it.second.isRecycled)it.second.recycle();it.third?.let{b->if(!b.isRecycled)b.recycle()}};pendingCrops=emptyList();pendingFrame=null}
    fun close(){closed=true;discard()}
    private fun active()=!closed&&live()&&view.isShown&&view.hasWindowFocus()&&view.width>=100&&view.height>=100
    fun handle(j:JSONObject,reply:(JSONObject)->Unit){
        val r=DesktopViewportProtocol.parse(j,nonce,profile)?:return
        fun ack(ok:Boolean,count:Int=0){if(!closed)reply(JSONObject().put("type","desktopViewportAck").put("nonce",nonce).put("requestId",r.requestId).put("accepted",ok).put("count",count))}
        if(r.action=="probe"){
            if(closed)return
            if(requests.size>=(if(background)240 else 90)||!requests.add(r.requestId)){ack(false,1);return}
            val code=when{!live()->1;!view.isShown||view.width<100||view.height<100->2;!view.hasWindowFocus()->3;else->0}
            ack(code==0,code);return
        }
        if(!active()||busy||requests.size>=(if(background)240 else 90)||!requests.add(r.requestId)){if(r.action=="photos")captureCounts[1]++;ack(false);return}
        if(pendingFrame!=null&&now()-pendingAt>1000)discard()
        if(r.action in setOf("commit","drop")){
            if(r.frameId!=pendingFrame){ack(false);return}
            if(r.action=="drop"){discard();ack(true);return}
            val count=pendingCrops.size
            for((t,b,o) in pendingCrops)images.put(t.postId,t.slot,b,o,t.textPoster)
            pendingCrops=emptyList();pendingFrame=null;captureCounts[7]+=count;ack(true,count);return
        }
        if(pendingFrame!=null){ack(false);return}
        if(r.action=="scroll"){
            if(scrolls>=(if(background)120 else 30)||lastScroll!=Long.MIN_VALUE&&now()-lastScroll<700){ack(false);return}
            val stamp=now();val props=MotionEvent.PointerProperties().apply{id=0;toolType=MotionEvent.TOOL_TYPE_MOUSE}
            val coords=MotionEvent.PointerCoords().apply{x=(view.width*r.x).toFloat();y=(view.height*r.y).toFloat();setAxisValue(MotionEvent.AXIS_VSCROLL,-6f)}
            val eventStamp=android.os.SystemClock.uptimeMillis()
            val event=MotionEvent.obtain(eventStamp,eventStamp,MotionEvent.ACTION_SCROLL,1,arrayOf(props),arrayOf(coords),0,0,1f,1f,0,0,InputDevice.SOURCE_MOUSE,0)
            try{if(!active()){ack(false);return};view.onGenericMotionEvent(event);scrolls++;lastScroll=stamp;ack(true)}finally{event.recycle()}
            return
        }
        if(!capturesEnabled){captureCounts[1]++;ack(false);return}
        captureCounts[0]++
        if(captures>=(if(background)50 else 20)||abs((r.width/r.height)/(view.width.toDouble()/view.height)-1)>0.005){captureCounts[2]++;ack(false);return}
        busy=true;captures++;val started=now()
        try{view.capturePixels().accept({frame->
            try{
                if(!active()){captureCounts[1]++;ack(false);return@accept}
                if(now()-started>3000){captureCounts[4]++;ack(false);return@accept}
                if(frame==null||frame.width!=view.width||frame.height!=view.height||frame.width.toLong()*frame.height>4_000_000){captureCounts[3]++;ack(false);return@accept}
                val crops=ArrayList<Triple<DesktopViewportProtocol.Tile,Bitmap,Bitmap?>>()
                try{
                    for(t in r.tiles){
                        val x=floor(t.x/r.width*frame.width).toInt()+2;val y=floor(t.y/r.height*frame.height).toInt()+2
                        val right=floor((t.x+t.width)/r.width*frame.width).toInt().coerceAtMost(frame.width)-2;val bottom=floor((t.y+t.height)/r.height*frame.height).toInt().coerceAtMost(frame.height)-2
                        if(x<0||y<0||right<=x||bottom<=y)throw IllegalArgumentException("crop")
                        val crop=Bitmap.createBitmap(frame,x,y,right-x,bottom-y);val factor=min(192.0/crop.width,144.0/crop.height).coerceAtMost(1.0)
                        val small=Bitmap.createScaledBitmap(crop,max(1,(crop.width*factor).toInt()),max(1,(crop.height*factor).toInt()),true)
                        val original=if(small===frame||small===crop)requireNotNull(small.copy(Bitmap.Config.ARGB_8888,false)) else small
                        val owned=if(t.textPoster)TextPosterPreview.label(original).also{original.recycle()}else original
                        val ocrFactor=min(1024.0/crop.width,1024.0/crop.height).coerceAtMost(1.0)
                        val ocrScaled=Bitmap.createScaledBitmap(crop,max(1,(crop.width*ocrFactor).toInt()),max(1,(crop.height*ocrFactor).toInt()),true)
                        val ocrOwned=if(ocrScaled===crop||ocrScaled===frame||ocrScaled===owned)requireNotNull(ocrScaled.copy(Bitmap.Config.ARGB_8888,false)) else ocrScaled
                        if(crop!==frame&&crop!==owned&&crop!==ocrOwned)crop.recycle();crops.add(Triple(t,owned,ocrOwned))
                    }
                    if(!active()||now()-started>3000){captureCounts[4]++;ack(false);return@accept}
                    // The entire frame is transient; only already-visible image rectangles survive.
                    pendingCrops=crops.toList();pendingFrame=r.requestId;pendingAt=now();captureCounts[6]++;crops.clear();ack(true,r.tiles.size)
                }finally{for((_,b,o) in crops){if(!b.isRecycled)b.recycle();o?.let{if(!it.isRecycled)it.recycle()}}}
            }catch(_:Exception){captureCounts[5]++;ack(false)}finally{frame?.recycle();busy=false}
        },{busy=false;captureCounts[5]++;ack(false)})}catch(_:Exception){busy=false;captureCounts[5]++;ack(false)}
    }
}
