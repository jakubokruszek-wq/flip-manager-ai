package pl.jakubokruszek.flipwatcher.geckopoc

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/** An optional second pass, never an extension of the source's existing deadline. */
internal object BackgroundMissingPhotoPolicy {
    const val MAX_POSTS=3
    const val TOTAL_MS=40_000L
    const val POST_MS=15_000L
    const val SAVE_RESERVE_MS=15_000L
    fun candidates(rows:List<DesktopRow>,group:String,hasPhoto:(String)->Boolean)=rows.take(50)
        .filter{it.intent=="SELL_PROPERTY"&&it.qualification=="CANDIDATE"&&it.usable&&!hasPhoto(it.postId)&&ReviewDataGate.matches(it.permalink,group,it.postId)}
        .distinctBy{it.postId}.take(MAX_POSTS)

    suspend fun run(rows:List<DesktopRow>,group:String,hasPhoto:(String)->Boolean,sourceDeadline:Long,
                    alive:()->Boolean,now:()->Long,read:suspend(DesktopRow)->Boolean):Map<String,Int> {
        val queue=candidates(rows,group,hasPhoto);val started=now()
        val end=minOf(started+TOTAL_MS,sourceDeadline-SAVE_RESERVE_MS)
        var attempted=0;var completed=0;var failed=0;var unresolved=0
        for(row in queue){
            if(!alive()||end-now()<POST_MS)break
            attempted++
            val result=try{withTimeoutOrNull(minOf(POST_MS,end-now())){read(row)}}
                catch(e:CancellationException){throw e}catch(_:Exception){failed++;continue}
            when(result){true->completed++;false->unresolved++;null->failed++}
        }
        return mapOf("photoDetailCandidates" to queue.size,"photoDetailAttempts" to attempted,
            "photoDetailCompleted" to completed,"photoDetailFailed" to failed,"photoDetailUnresolved" to unresolved,
            "photoDetailElapsedMs" to (now()-started).coerceIn(0,TOTAL_MS).toInt())
    }
}
