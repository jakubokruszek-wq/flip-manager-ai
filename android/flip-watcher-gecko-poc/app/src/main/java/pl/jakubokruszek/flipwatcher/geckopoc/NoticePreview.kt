package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.AtomicFile
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.mozilla.geckoview.GeckoResult
import java.io.File
import kotlin.coroutines.resumeWithException

/** One explicitly requested own-page image, private cache only. Never an upload/report attachment. */
internal object NoticePreview {
    private const val KEY="notice_preview_requested_until"
    private const val REQUEST_MS=5*60_000L
    private const val IMAGE_MS=10*60_000L
    private fun file(context:Context)=AtomicFile(File(context.cacheDir,"watcher-blocking-notice.jpg"))
    fun state(context:Context,now:Long=System.currentTimeMillis()):Int {
        if(WatcherAutomation.preferences(context).getLong(KEY,0)>now)return 1
        val f=file(context).baseFile
        val valid=f.isFile&&f.length() in 1..3_000_000L&&now-f.lastModified() in 0..IMAGE_MS
        if(!valid)file(context).delete()
        return if(valid)2 else 0
    }
    fun request(context:Context,now:Long=System.currentTimeMillis()) {
        if(state(context,now)==1)return
        file(context).delete()
        check(WatcherAutomation.preferences(context).edit().putLong(KEY,now+REQUEST_MS).commit())
    }
    fun clear(context:Context){file(context).delete();WatcherAutomation.preferences(context).edit().remove(KEY).commit()}
    fun load(context:Context):Bitmap? {
        if(state(context)!=2)return null
        val f=file(context).baseFile
        val bounds=BitmapFactory.Options().apply{inJustDecodeBounds=true}
        BitmapFactory.decodeFile(f.absolutePath,bounds)
        if(bounds.outWidth<=0||bounds.outHeight<=0||bounds.outWidth.toLong()*bounds.outHeight>4_000_000)return null
        return BitmapFactory.decodeFile(f.absolutePath)
    }
    suspend fun capture(context:Context,stillOwnPage:()->Boolean,frame:()->GeckoResult<Bitmap>,timeoutMs:Long=2500):Boolean=withContext(Dispatchers.Main){
        var bitmap:Bitmap?=null
        try {
            val prefs=WatcherAutomation.preferences(context)
            val until=prefs.getLong(KEY,0);val stamp=System.currentTimeMillis()
            if(until<=stamp||until>stamp+REQUEST_MS||!stillOwnPage())return@withContext false
            bitmap=withTimeoutOrNull(timeoutMs){ownedBitmap(frame())}?:return@withContext false
            val owned=checkNotNull(bitmap)
            if(!stillOwnPage()||System.currentTimeMillis()>=until||owned.width.toLong()*owned.height>4_000_000)return@withContext false
            withContext(Dispatchers.IO){
                val cache=file(context);val output=cache.startWrite()
                try {
                    check(owned.compress(Bitmap.CompressFormat.JPEG,85,output))
                    currentCoroutineContext().ensureActive()
                    check(output.channel.size() in 1..3_000_000L)
                    cache.finishWrite(output)
                }catch(e:Exception){cache.failWrite(output);throw e}
            }
            if(prefs.getLong(KEY,0)==until)check(prefs.edit().remove(KEY).commit())
            true
        }catch(e:CancellationException){throw e}
        catch(_:Exception){false}
        finally{bitmap?.recycle()}
    }
    private suspend fun ownedBitmap(result:GeckoResult<Bitmap>):Bitmap=suspendCancellableCoroutine{continuation->
        result.accept({bitmap->
            if(bitmap==null){if(continuation.isActive)continuation.resumeWithException(IllegalStateException("NOTICE_PREVIEW_EMPTY"))}
            else if(continuation.isActive)continuation.resume(bitmap,onCancellation={_,value,_->value.recycle()}) else bitmap.recycle()
        },{error->if(continuation.isActive)continuation.resumeWithException(error?:IllegalStateException("NOTICE_PREVIEW_FAILED"))})
    }
}
