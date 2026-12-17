package pl.jakubokruszek.flipwatcher.geckopoc

import org.json.JSONObject

/** Selected fields; private archive never restores a live browser grant or document proof. */
data class DesktopRow(val postId:String,val permalink:String,val layer:String,val price:Double?,val priceSource:String,val area:Double?,val rooms:Int?,val district:String?,val neighborhood:String?,val street:String?,val intent:String,val usable:Boolean,val photos:Int,val qualification:String="CLASSIFIER")
data class DesktopReply(val status:String,val reason:String,val rows:List<DesktopRow>,val stats:Map<String,Int>,val postTexts:Map<String,String> = emptyMap())
data class DesktopDocumentProof(val documentId:String,val timeOrigin:Double) {
    override fun toString()="DesktopDocumentProof(redacted)"
}
object DesktopProtocol {
    fun documentProofDenied(message:Any?,nonce:String):Boolean {
        val j=ScanProtocol.asJson(message)?:return false
        return j.keys().asSequence().toSet()==setOf("type","nonce","documentId","timeOrigin")&&j.opt("type")=="desktopDocumentProof"&&j.opt("nonce")==nonce&&j.isNull("documentId")&&j.isNull("timeOrigin")
    }
    fun documentProof(message:Any?,nonce:String):DesktopDocumentProof?=runCatching {
        val j=ScanProtocol.asJson(message)?:return null
        if(j.keys().asSequence().toSet()!=setOf("type","nonce","documentId","timeOrigin")||j.opt("type")!="desktopDocumentProof"||j.opt("nonce")!=nonce)return null
        val id=j.getString("documentId");if(java.util.UUID.fromString(id).toString()!=id)return null
        val time=j.opt("timeOrigin");if(time !is Number||!time.toDouble().isFinite()||time.toDouble()<=0)return null
        DesktopDocumentProof(id,time.toDouble())
    }.getOrNull()

    fun gestureHint(message:JSONObject,nonce:String):String? {
        if(message.keys().asSequence().toSet()!=setOf("type","nonce","stage")||message.optString("type")!="desktopGestureHint"||message.optString("nonce")!=nonce)return null
        return message.optString("stage").takeIf{it in setOf("WAITING","ANCHORED","NOTICE")}
    }
    val statKeys=listOf("candidates","dom","hydration","network","duplicates","rejected","ambiguous","scripts","scrollSteps","scrollMoves","requests","bytes","verified","desktop","filtered","completed","streamErrors","decodeErrors","oversize","limitSkipped","articles","mobile","scrollSeen","scrollNoRange","scrollHidden","scrollOffscreen","scrollUnbound","scrollRoot","scrollInner","scrollHit","scrollElapsedMs","scrollStalls","scrollAtEnd","scrollNoTarget","scrollTailAttempts","scrollTailMoves","pageFocused","pageVisible","scrollNativeSteps","scrollNativeMoves","photoPreviewFrames","photoPreviews","viewportHeight","visualViewportHeight","rootRemaining","viewportModule","viewportGranted","viewportReady","viewportProbeCode","nativeRequests","nativeRejected","nativeTimeout","pointMisses","mediaBindingPosts","pointProbes","pointEmpty","pointFrame","pointForeign","pointForm","pointDialog","pointComment","pointCommentable","pointChrome","pointUnbound","pointWidget","pointCache","pointCacheCards","pointRects","viewportWidth","visualWidth","visualOffsetX","visualOffsetY","visualScale100","gestureRequested","gestureTouches","gestureAnchored","gestureRejected","gestureWaitMs","gestureScrollSteps","gestureScrollMoves","noticeDetected","noticeClosed","noticeReason","noticeModals","noticeVisible","noticeNameSource","photoExactCards","photoNetworkCards","photoSources","photoIdentityRejected","photoUnready","photoGeometryRejected","photoOccluded","photoAlreadyDone","photoSelected","photoRawImg","photoRawSvg","photoRawCss","photoOwnerRejected","photoScopeRejected","photoAnchorRejected","photoSizeRejected","photoSourceRejected","photoCssUnready","scrollFast","scrollCadenceMs","photoNetworkAnchors","photoSvgBounds","photoTinyBound","photoDocumentNodes","photoDocumentBound","photoDocumentSelected","textExpandAttempts","textExpanded","textExpandRejected","textFullRecords","textExpandArmed","textCardsBound","textMessageNodes","textControlNodes","textRecognized","dataPrice","dataArea","dataRooms","dataLocation","dataNoText")
    private val rowKeys=setOf("postId","permalink","layer","price","priceSource","area","rooms","district","neighborhood","street","intent","usable","photos","qualification")
    val qualifications=setOf("CANDIDATE","NO_TEXT","FOREIGN_CITY","NOT_PROPERTY","INTENT","MISSING_FIELDS","CONFLICT","CLASSIFIER")
    val intents=setOf("SELL_PROPERTY","BUY_PROPERTY","RENT_OFFER","RENT_WANTED","SERVICE","OTHER","UNKNOWN")
    fun parse(message:Any?,nonce:String,group:String=PocPolicy.APPROVED_GROUP_ID,allowPostText:Boolean=false,profile:Boolean=false):DesktopReply? = runCatching {
        val j=ScanProtocol.asJson(message)?:return null
        if(j.keys().asSequence().toSet() !in (if(allowPostText)setOf(setOf("type","nonce","status","reason","rows","stats"),setOf("type","nonce","status","reason","rows","stats","postTexts"))else setOf(setOf("type","nonce","status","reason","rows","stats")))||j.opt("type")!="desktopPreviewResult"||j.opt("nonce")!=nonce)return null
        val status=j.optString("status");val reason=j.optString("reason")
        if(status !in setOf("OK","STOP","WAIT_FRESH")||reason !in setOf("DONE","CONTEXT","ERROR","BUSY","FRESHNESS","NOTICE_BLOCKED"))return null
        if((status=="OK")!=(reason=="DONE")||(status=="WAIT_FRESH")!=(reason=="FRESHNESS"))return null
        val stats=parseStats(j.getJSONObject("stats"),if(allowPostText)50 else 20)?:return null
        if(reason=="NOTICE_BLOCKED"&&stats.getValue("noticeReason")==0)return null
        val a=j.getJSONArray("rows");if(a.length()>(if(allowPostText)50 else 20)||(status!="OK"&&a.length()!=0))return null
        if(status=="OK"&&stats.getValue("verified")!=1)return null
        val seen=HashSet<String>();val rows=(0 until a.length()).map {i->
            val r=a.getJSONObject(i);if(r.keys().asSequence().toSet()!=rowKeys)return null
            val id=r.getString("postId");val link=r.getString("permalink")
            if(!ProfileIdentity.postId(id,profile)||link!=WatcherGroup(group,"Source",if(profile)"PROFILE"else"GROUP").postUrl(id)||!seen.add(id))return null
            fun num(key:String,min:Double,max:Double):Double? {if(r.isNull(key))return null;val v=r.get(key);require(v is Number);val n=v.toDouble();require(n.isFinite()&&n in min..max);return n}
            fun text(key:String,max:Int):String? {if(r.isNull(key))return null;val v=r.get(key);require(v is String&&v.length in 1..max&&!Regex("https?://|[\\p{Cc}]").containsMatchIn(v));return v}
            val price=num("price",1.0,20_000_000.0);val area=num("area",1.0,9999.0);val rooms=num("rooms",1.0,20.0)
            if(rooms!=null&&rooms%1.0!=0.0)return null
            val source=r.getString("priceSource");if(source !in setOf("NONE","EXPLICIT_TOTAL","THOUSANDS_TOTAL","DERIVED_FROM_PRICE_PER_M2")||(price==null)!=(source=="NONE"))return null
            val layer=r.getString("layer");if(layer !in setOf("DOM","HYDRATION","NETWORK","MIXED"))return null
            val intent=r.getString("intent");if(intent !in intents||r.opt("usable") !is Boolean||r.opt("photos") !is Int||r.getInt("photos") !in 0..20)return null
            val district=text("district",30);if(district!=null&&district !in setOf("Bałuty","Widzew","Polesie","Śródmieście","Górna"))return null
            val qualification=r.getString("qualification");if(qualification !in qualifications)return null
            DesktopRow(id,link,layer,price,source,area,rooms?.toInt(),district,text("neighborhood",40),text("street",80),intent,r.getBoolean("usable"),r.getInt("photos"),qualification)
        }
        if(stats.getValue("candidates")!=rows.size)return null
        val postTexts=linkedMapOf<String,String>()
        if(j.has("postTexts")){
            val texts=j.getJSONArray("postTexts");if(texts.length()>rows.size||status!="OK")return null
            var chars=0
            for(i in 0 until texts.length()){
                val t=texts.getJSONObject(i);if(t.keys().asSequence().toSet()!=setOf("postId","permalink","text"))return null
                val id=t.getString("postId");val text=t.getString("text")
                if(id !in seen||postTexts.containsKey(id)||t.getString("permalink")!=WatcherGroup(group,"Source",if(profile)"PROFILE"else"GROUP").postUrl(id)||text.isBlank()||text.length>12000||Regex("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f]").containsMatchIn(text))return null
                chars+=text.length;if(chars>64000)return null
                postTexts[id]=text
            }
        }
        DesktopReply(status,reason,rows,stats,postTexts)
    }.getOrNull()
    fun parseStats(j:JSONObject,maxPosts:Int=20):Map<String,Int>? {
        if(j.keys().asSequence().toSet()!=statKeys.toSet())return null
        val result=statKeys.associateWith{key->val v=j.opt(key);if(v !is Int||v<0||v>(if(key=="bytes")4194304 else if(key=="scrollElapsedMs")if(maxPosts==50)90000 else 30000 else if(key=="gestureWaitMs")15000 else 10000))return null;v}
        val fast=result.getValue("scrollFast");val cadence=result.getValue("scrollCadenceMs")
        if(fast !in 0..1||fast==1&&cadence !in (if(maxPosts==50)setOf(500,750) else setOf(500))||fast==0&&cadence !in setOf(0,1000)||fast==1&&result.getValue("gestureRequested")!=0)return null
        val stepLimit=if(maxPosts==50)if(fast==1)120 else 90 else if(fast==1)60 else 30
        if(result.getValue("candidates")>maxPosts||result.getValue("verified")>1||result.getValue("desktop")>1||result.getValue("scrollSteps")>stepLimit||result.getValue("scrollMoves")>result.getValue("scrollSteps"))return null
        if(result.getValue("scrollSeen")>512||result.getValue("scrollHit")>stepLimit||result.getValue("scrollRoot")>1||result.getValue("scrollInner")>1||listOf("scrollNoRange","scrollHidden","scrollOffscreen","scrollUnbound").any{result.getValue(it)>512})return null
        if(result.getValue("scrollStalls")>result.getValue("scrollSteps")-result.getValue("scrollMoves")||result.getValue("scrollAtEnd")>512||result.getValue("scrollNoTarget")>stepLimit)return null
        if(result.getValue("scrollTailAttempts")>2||result.getValue("scrollTailAttempts")>result.getValue("scrollSteps")||result.getValue("scrollTailMoves")>result.getValue("scrollTailAttempts")||result.getValue("scrollTailMoves")>result.getValue("scrollMoves")||result.getValue("pageFocused")>1||result.getValue("pageVisible")>1)return null
        if(result.getValue("scrollNativeSteps")>result.getValue("scrollSteps")||result.getValue("scrollNativeMoves")>result.getValue("scrollNativeSteps")||result.getValue("scrollNativeMoves")>result.getValue("scrollMoves")||result.getValue("photoPreviewFrames")>maxPosts||result.getValue("photoPreviews")>maxPosts*3)return null
        if(listOf("viewportModule","viewportGranted","viewportReady").any{result.getValue(it)>1}||result.getValue("viewportProbeCode")>4||result.getValue("nativeRequests")>(if(maxPosts==50)120 else 30)||result.getValue("nativeRejected")+result.getValue("nativeTimeout")>result.getValue("nativeRequests")||result.getValue("mediaBindingPosts")>maxPosts||result.getValue("pointMisses")>stepLimit)return null
        if(listOf("pointProbes","pointEmpty","pointFrame","pointForeign","pointForm","pointComment","pointCommentable","pointChrome","pointUnbound","pointWidget").any{result.getValue(it)>64}||result.getValue("pointDialog")>64||result.getValue("pointCache")>1||result.getValue("pointCacheCards")>100||result.getValue("pointRects")>4)return null
        if(result.getValue("gestureRequested")>1||result.getValue("gestureAnchored")>result.getValue("gestureRequested")||result.getValue("gestureAnchored")>result.getValue("gestureTouches")||result.getValue("gestureTouches")>20||result.getValue("gestureRejected")>20||result.getValue("gestureScrollSteps")>result.getValue("scrollSteps")||result.getValue("gestureScrollMoves")>result.getValue("gestureScrollSteps")||result.getValue("gestureScrollMoves")>result.getValue("scrollMoves"))return null
        if(result.getValue("noticeDetected")>1||result.getValue("noticeClosed")>result.getValue("noticeDetected"))return null
        if(result.getValue("noticeReason")>12||result.getValue("noticeModals")>64||result.getValue("noticeVisible")>result.getValue("noticeModals")||result.getValue("noticeNameSource")>3)return null
        if(result.getValue("photoDocumentSelected")>result.getValue("photoDocumentBound")||result.getValue("photoDocumentBound")>result.getValue("photoDocumentNodes"))return null
        if(result.getValue("textExpandAttempts")>20||result.getValue("textExpanded")>result.getValue("textExpandAttempts"))return null
        if(result.getValue("textExpandArmed")>1||listOf("dataPrice","dataArea","dataRooms","dataLocation","dataNoText").any{result.getValue(it)>result.getValue("candidates")})return null
        return result
    }
    fun emptyStats()=statKeys.associateWith{0}
}
