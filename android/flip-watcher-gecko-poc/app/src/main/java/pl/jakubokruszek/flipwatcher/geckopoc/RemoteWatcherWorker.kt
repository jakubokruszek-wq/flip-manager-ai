package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.work.WorkerParameters
import androidx.work.multiprocess.RemoteCoroutineWorker

/** WorkManager stays in the dashboard process; Gecko owns the original profile in the engine. */
class RemoteWatcherWorker(context:Context,private val parameters:WorkerParameters):RemoteCoroutineWorker(context,parameters) {
    override suspend fun doRemoteWork():Result {
        check(WatcherProcess.scanner){"ENGINE_PROCESS_REQUIRED"}
        if(WatcherAutomation.preferences(applicationContext).getBoolean(WatcherScanSchedule.ACCEPTANCE,false)&&inputData.getString(RemoteEngineFixture.NONCE)==null)return Result.success()
        if(WatcherScanService.running)return Result.success()
        if(!WatcherEngineLifecycle.beginWork())return Result.retry()
        return try {
            RemoteEngineFixture.run(applicationContext,inputData)?.let{return it}
            val worker=object:WatcherAutomationWorker(applicationContext,parameters){
                override fun interruptionReason()=this@RemoteWatcherWorker.stopReason
            }
            worker.doWork()
        }finally{WatcherEngineLifecycle.endWork()}
    }
}
