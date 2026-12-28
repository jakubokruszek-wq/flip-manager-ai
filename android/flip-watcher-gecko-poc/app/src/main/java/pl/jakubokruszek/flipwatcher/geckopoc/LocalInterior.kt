package pl.jakubokruszek.flipwatcher.geckopoc

import android.graphics.*
import android.os.SystemClock
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.label.ImageLabeling
import com.google.mlkit.vision.label.ImageLabeler
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/** Only a ranking hint. No label establishes sale intent or property facts. */
internal class LocalInterior {
    companion object {
        fun weight(index:Int, confidence:Float)=if(confidence>=0.60f) when(index){
            72,154,289,376 -> 4 // Bathroom, bedroom, room, kitchen
            7,101,157 -> 2 // Sink, cabinetry, couch
            else -> 0
        } else 0
    }
    val scores=mutableMapOf<String,Int>()
    private var total=0
    var checked=0
        private set
    private var hits=0
    private var failed=0
    fun stats()=mapOf("interiorTotal" to total,"interiorChecked" to checked,
        "interiorHits" to hits,"interiorFailed" to failed)

    private fun open():ImageLabeler {
        val options=ImageLabelerOptions.Builder().setConfidenceThreshold(0.60f).build()
        return try { ImageLabeling.getClient(options) } catch(e:IllegalStateException){
            if(!WatcherProcess.scanner)throw e
            WatcherProcess.initializeScannerOcr()
            ImageLabeling.getClient(options)
        }
    }

    suspend fun analyze(ids:List<String>, crops:(String)->List<Bitmap>, alive:()->Boolean, deadline:Long){
        val photos=ids.distinct().flatMap{id->crops(id).distinct().map{id to it}}
        total+=photos.size
        val budget=minOf(15000L,deadline-SystemClock.elapsedRealtime())
        if(photos.isEmpty()||budget<=0||!alive())return
        withTimeoutOrNull(budget){
            val client=try{open()}catch(_:Exception){failed+=photos.size;return@withTimeoutOrNull}
            try {
                for((id,source) in photos){
                    if(!alive()||SystemClock.elapsedRealtime()>=deadline)break
                    val score=classify(client,source)
                    if(score==null){failed++;continue}
                    checked++
                    if(score>0){
                        hits++
                        scores[id]=maxOf(scores[id]?:0,score)
                    }
                }
            } finally { runCatching{client.close()} }
        }
    }

    // Only the asynchronous task owns the copy, even when the group times out.
    private suspend fun classify(client:ImageLabeler,source:Bitmap):Int?=suspendCancellableCoroutine { c ->
        if(source.isRecycled){c.resume(null);return@suspendCancellableCoroutine}
        val scale=minOf(1f,360f/maxOf(source.width,source.height))
        val copy=Bitmap.createBitmap(maxOf(1,(source.width*scale).toInt()),
            maxOf(1,(source.height*scale).toInt()),Bitmap.Config.ARGB_8888)
        try{
            Canvas(copy).drawBitmap(source,null,Rect(0,0,copy.width,copy.height),Paint(Paint.FILTER_BITMAP_FLAG))
            client.process(InputImage.fromBitmap(copy,0)).addOnCompleteListener{task->
                copy.recycle()
                if(c.isActive)c.resume(if(task.isSuccessful)
                    task.result.maxOfOrNull{weight(it.index,it.confidence)}?:0 else null)
            }
        }catch(_:Exception){copy.recycle();if(c.isActive)c.resume(null)}
    }
}
