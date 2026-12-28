package pl.jakubokruszek.flipwatcher.geckopoc

import android.graphics.Bitmap
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Bundled Latin model, no download/cloud API. Takes bitmap ownership, even on cancellation. */
object LocalOcr{
 // Produce an independent, bounded copy. The feed owns and reuses the source.
 internal fun posterCopy(source:Bitmap):Bitmap {
  val scale=minOf(3f,1280f/maxOf(source.width,source.height))
  val out=Bitmap.createBitmap((source.width*scale).toInt().coerceAtLeast(1),
      (source.height*scale).toInt().coerceAtLeast(1),Bitmap.Config.ARGB_8888)
  val paint=android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
  val matrix=android.graphics.ColorMatrix(floatArrayOf(
      -0.45f,-0.90f,-0.15f,0f,319f,
      -0.45f,-0.90f,-0.15f,0f,319f,
      -0.45f,-0.90f,-0.15f,0f,319f,
      0f,0f,0f,1f,0f))
  paint.colorFilter=android.graphics.ColorMatrixColorFilter(matrix)
  android.graphics.Canvas(out).drawBitmap(source,null,android.graphics.Rect(0,0,out.width,out.height),paint)
  return out
 }
 private val active=java.util.concurrent.atomic.AtomicBoolean(false)
 suspend fun readOwned(bitmap:Bitmap):String=suspendCancellableCoroutine{continuation->
  if(!active.compareAndSet(false,true)){if(!bitmap.isRecycled)bitmap.recycle();continuation.resumeWithException(IllegalStateException("OCR_BUSY"));return@suspendCancellableCoroutine}
  val client=try{
   try{TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)}
   catch(e:IllegalStateException){
    if(!WatcherProcess.scanner)throw e
    // ML Kit's manifest provider runs in the default process only.
    WatcherProcess.initializeScannerOcr()
    TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
   }
  }catch(_:Exception){if(!bitmap.isRecycled)bitmap.recycle();active.set(false);continuation.resumeWithException(IllegalStateException("OCR_INIT"));return@suspendCancellableCoroutine}
  try{client.process(InputImage.fromBitmap(bitmap,0)).addOnCompleteListener{task->
   val value=runCatching{if(task.isSuccessful)task.result.text.take(12000) else null}.getOrNull()
   if(!bitmap.isRecycled)bitmap.recycle();runCatching{client.close()};active.set(false)
   if(continuation.isActive){if(value!=null)continuation.resume(value) else continuation.resumeWithException(IllegalStateException("OCR_FAILED"))}
  }}catch(e:Exception){if(!bitmap.isRecycled)bitmap.recycle();runCatching{client.close()};active.set(false);if(continuation.isActive)continuation.resumeWithException(IllegalStateException("OCR_FAILED"))}
  // Cancelling never recycles a bitmap while ML Kit is still reading it. Its task owns cleanup.
 }
}
