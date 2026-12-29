package pl.jakubokruszek.flipwatcher.geckopoc

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/** Stable numeric outcomes, never URL, document text or exception messages. */
internal object PhotoDetailReason {
    const val CAPTURED=1;const val INPUT=2;const val STOPPED=3;const val NAVIGATION=4
    const val LOAD_ERROR=5;const val CRASH=6;const val KILLED=7;const val PORT_LOST=8
    const val LOCATION_TIMEOUT=9;const val PORT_TIMEOUT=10;const val FRAME_TIMEOUT=11;const val DOM_TIMEOUT=12;const val LOGIN=13
    const val REPLY_TIMEOUT=14;const val REPLY_INVALID=15;const val READER_CONTEXT=16;const val READER_ERROR=17
    const val OWN_POST_MISSING=18;const val ROW_MISMATCH=19;const val IMAGE_CONTEXT=20;const val IMAGE_PROTOCOL=21
    const val NO_IMAGE=22;const val UNLOADED=23;const val OCCLUDED=24;const val NO_ACK=25;const val AMBIGUOUS=26
    const val NO_MEDIA_DATA=27;const val NO_RENDITION=28;const val OWNER_FILTER=29;const val COPY_FAILED=30
    const val EXCEPTION=32;const val READER_HIDDEN=34;const val READER_UNFOCUSED=35
    // 81..85 identify the stage interrupted by the per-post timeout.
    fun timeout(stage:Int)=80+stage.coerceIn(1,5)
    fun image(value:String)=when(value){
        "CAPTURED"->CAPTURED;"CONTEXT"->IMAGE_CONTEXT;"PROTOCOL"->IMAGE_PROTOCOL;"NO_PROOF"->OWN_POST_MISSING
        "NO_IMAGE"->NO_IMAGE;"UNLOADED"->UNLOADED;"OCCLUDED"->OCCLUDED;"NO_ACK"->NO_ACK;"AMBIGUOUS"->AMBIGUOUS
        "NO_MEDIA_DATA"->NO_MEDIA_DATA;"NO_RENDITION"->NO_RENDITION;"OWNER_FILTER"->OWNER_FILTER;else->IMAGE_PROTOCOL
    }
}
internal class PhotoDetailAttempt {
    var reason=0;var stage=1;var frames=0;var readyMs=0;var boundCards=0;var images=0;var imageRejected=0
    var readerStage=0;var readAttempts=0;var imageAttempts=0
    fun finish(code:Int):Boolean {reason=code;return code==PhotoDetailReason.CAPTURED}
}

/** An optional second pass, never an extension of the source's existing deadline. */
internal object BackgroundMissingPhotoPolicy {
    const val MAX_POSTS=6
    const val TOTAL_MS=60_000L
    const val POST_MS=15_000L
    // Allow slow first paints to borrow time from the third optional attempt.
    // Preserve 15s for a second attempt when a full budget is available.
    fun attemptBudget(remaining:Long)=minOf(22_000L,remaining)
    const val SAVE_RESERVE_MS=15_000L
    fun candidates(rows:List<DesktopRow>,group:String,offset:Int=0,rank:((String)->Int)?=null,scores:Map<String,Int> = emptyMap(),needsText:Set<String> = emptySet(),hasPhoto:(String)->Boolean):List<DesktopRow> {
        val own=rows.take(50).filter{ReviewDataGate.matches(it.permalink,group,it.postId)}
        val sales=own.filter{OfferQuality.confirmedSale(it)&&!hasPhoto(it.postId)}
        val unread=own.filter{it.intent=="UNKNOWN"&&it.qualification=="NO_TEXT"&&!it.usable}
            .sortedByDescending{it.photos>0||hasPhoto(it.postId)}
        if(rank!=null){
            // Reserve a slot for a missing caption even in a feed full of sales without photos.
            val captions=own.filter{it.postId in needsText&&OfferQuality.confirmedSale(it)&&hasPhoto(it.postId)}
                .distinctBy{it.postId}.sortedBy{rank(it.postId)}
            val pending=sales.sortedBy{rank(it.postId)}
            val queued=unread.distinctBy{it.postId}.sortedBy{rank(it.postId)}
            val media=queued.filter{it.photos>0||hasPhoto(it.postId)}
            val posters=media.filter{(scores[it.postId]?:0)>0}
                .sortedWith(compareBy<DesktopRow>{rank(it.postId)>=0}.thenByDescending{scores[it.postId]?:0}.thenBy{rank(it.postId)})
            val first=posters.filter{rank(it.postId)<0}.take(1)
            return (first+pending.take(1)+captions.take(1)+media.take(1)+captions.drop(1).take(1)+posters.take(2)+queued.take(1)+pending.drop(1)+captions.drop(2)+posters+queued)
                .distinctBy{it.postId}.take(MAX_POSTS)
        }
        // Interleave the front and middle of the feed before advancing on later scans.
        val split=(unread.size+1)/2
        val order=buildList<DesktopRow>{
            for(index in 0 until split){
                add(unread[index])
                unread.getOrNull(index+split)?.let{add(it)}
            }
        }
        val start=if(order.isEmpty())0 else offset.coerceAtLeast(0)%order.size
        return (sales+order.drop(start)+order.take(start)).distinctBy{it.postId}.take(MAX_POSTS)
    }

    suspend fun run(rows:List<DesktopRow>,group:String,hasPhoto:(String)->Boolean,sourceDeadline:Long,
                    alive:()->Boolean,now:()->Long,offset:Int=0,rank:((String)->Int)?=null,scores:Map<String,Int> = emptyMap(),needsText:Set<String> = emptySet(),read:suspend(DesktopRow,PhotoDetailAttempt)->Boolean):Map<String,Int> {
        val queue=candidates(rows,group,offset,rank,scores,needsText,hasPhoto);val started=now()
        val end=minOf(started+TOTAL_MS,sourceDeadline-SAVE_RESERVE_MS)
        val attempts=mutableListOf<PhotoDetailAttempt>();var completed=0;var failed=0;var unresolved=0
        for(row in queue){
            if(!alive()||end-now()<POST_MS)break
            val attempt=PhotoDetailAttempt();attempts.add(attempt)
            val result=try{withTimeoutOrNull(attemptBudget(end-now())){read(row,attempt)}}
                catch(e:CancellationException){throw e}catch(_:Exception){attempt.reason=PhotoDetailReason.EXCEPTION;null}
            if(result==null){if(attempt.reason!=PhotoDetailReason.EXCEPTION)attempt.reason=PhotoDetailReason.timeout(attempt.stage);failed++}
            else if(result&&attempt.reason==PhotoDetailReason.CAPTURED)completed++
            else {if(attempt.reason==0)attempt.reason=PhotoDetailReason.EXCEPTION;unresolved++}
        }
        // Only the first three have per-row diagnostics in the 160-field report. One-based index into the report's posts array, zero if no attempt.
        // Feed enrichment maps without sorting, so each reason stays attributable.
        fun position(index:Int)=if(index in attempts.indices)rows.indexOfFirst{it.postId==queue[index].postId}+1 else 0
        // 17 detail fields +126 reader +10 renderer +1 elapsed +2 capture time +4 queue =160.
        return mapOf("photoDetailCandidates" to queue.size,"photoDetailAttempts" to attempts.size,
            "photoDetailCompleted" to completed,"photoDetailFailed" to failed,"photoDetailUnresolved" to unresolved,
            "photoDetailElapsedMs" to (now()-started).coerceIn(0,TOTAL_MS).toInt(),
            "photoDetailReason1" to (attempts.getOrNull(0)?.reason?:0),"photoDetailReason2" to (attempts.getOrNull(1)?.reason?:0),"photoDetailReason3" to (attempts.getOrNull(2)?.reason?:0),
            "photoDetailFrames" to attempts.sumOf{it.frames}.coerceIn(0,100_000_000),"photoDetailReadyMs" to (attempts.maxOfOrNull{it.readyMs}?:0),
            "photoDetailRow1" to position(0),"photoDetailRow2" to position(1),
            "photoDetailRow3" to position(2),"photoDetailReaderStage" to (attempts.maxOfOrNull{it.readerStage}?:0),
            "photoDetailReadAttempts" to attempts.sumOf{it.readAttempts},"photoDetailImageAttempts" to attempts.sumOf{it.imageAttempts})
    }
}
