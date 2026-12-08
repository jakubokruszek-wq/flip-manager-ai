package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.work.WorkerParameters
import androidx.work.multiprocess.RemoteCoroutineWorker
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Only this process runs production scans. Its Application never owns an Activity. */
class RemoteWatcherWorker(context:Context,private val parameters:WorkerParameters):RemoteCoroutineWorker(context,parameters) {
    override suspend fun doRemoteWork():Result {
        check(WatcherProcess.scanner){"SCANNER_PROCESS_REQUIRED"}
        RemoteScannerFixture.run(applicationContext,inputData,parameters)?.let{return it}
        val session=WatcherSessionSync(applicationContext)
        val scanner=object:WatcherAutomationWorker(applicationContext,parameters) {
            override fun interruptionReason()=this@RemoteWatcherWorker.stopReason
            override suspend fun prepareBrowser(){session.ensure()}
            override suspend fun scan(group:WatcherGroup,progress:(String)->Unit):SavedResult {
                session.ensure()
                return try{super.scan(group,progress)}finally{
                    withContext(NonCancellable){withTimeoutOrNull(8000){runCatching{session.flush()}.onFailure{session.invalidate()}}}
                }
            }
        }
        return scanner.doWork()
    }
}
