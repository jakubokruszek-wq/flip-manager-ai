package pl.jakubokruszek.flipwatcher.geckopoc
import android.content.Context
import androidx.work.WorkerParameters
import androidx.work.multiprocess.RemoteCoroutineWorker
/** Explicit comparison uses the engine too; it cannot instantiate a second profile in the dashboard. */
class RemoteRenderComparisonWorker(context:Context,private val parameters:WorkerParameters):RemoteCoroutineWorker(context,parameters){
    override suspend fun doRemoteWork():Result {
        check(WatcherProcess.scanner)
        if(!WatcherEngineLifecycle.beginDiagnosticWork())return Result.retry()
        return try{RenderComparisonWorker(applicationContext,parameters).doWork()}
        finally{WatcherEngineLifecycle.diagnosticFinished();WatcherEngineLifecycle.endWork()}
    }
}
