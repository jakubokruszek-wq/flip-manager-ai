package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.work.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.Job
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.TimeUnit

object WatcherAutomation {
    @Volatile private var showing=false
    var uiVisible:Boolean
        get()=showing&&(WatcherProcess.scanner||GeckoHost.fixtureRuntimeAllowed)
        set(value){showing=value}
    val lock=Mutex()
    fun preferences(context:Context)=WatcherPreferences.get(context,"watcher-automation-v1")
    fun enabled(context:Context)=preferences(context).getBoolean("enabled",false)
    private const val WINDOW_TAG="watcher-window-v2"
    internal const val CONTINUATION_TAG="watcher-continuation-v1"
    internal const val CONTINUATION_DELAY_MS=30_000L
    internal const val RECOVERY_WORK="watcher-interruption-recovery-v1"
    internal fun recoverInterrupted(context:Context,enqueue:(String,ExistingWorkPolicy,OneTimeWorkRequest)->Unit={name,policy,work->WorkManager.getInstance(context).enqueueUniqueWork(name,policy,work);Unit}){
        if(WatcherProcess.dispatch(context,"recover"))return
        if(!enabled(context))return
        // Independent from the interrupted continuation's dependency chain. KEEP
        // coalesces repeated stops; WorkManager may also reschedule the original.
        val work=WatcherProcess.request(context)
            .setInitialDelay(CONTINUATION_DELAY_MS,TimeUnit.MILLISECONDS)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .addTag(CONTINUATION_TAG).build()
        enqueue(RECOVERY_WORK,ExistingWorkPolicy.KEEP,work)
        check(preferences(context).edit().putLong("continuation_at",System.currentTimeMillis()+CONTINUATION_DELAY_MS).commit())
    }
    internal fun continuation(context:Context,enqueue:(String,ExistingWorkPolicy,OneTimeWorkRequest)->Unit={name,policy,work->WorkManager.getInstance(context).enqueueUniqueWork(name,policy,work);Unit}){
        if(WatcherProcess.dispatch(context,"continue"))return
        if(!enabled(context))return
        val work=WatcherProcess.request(context)
            .setInitialDelay(CONTINUATION_DELAY_MS,TimeUnit.MILLISECONDS)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .addTag(CONTINUATION_TAG).build()
        enqueue(CONTINUATION_TAG,ExistingWorkPolicy.APPEND_OR_REPLACE,work)
        check(preferences(context).edit().putLong("continuation_at",System.currentTimeMillis()+CONTINUATION_DELAY_MS).commit())
    }
    internal fun resume(context:Context,enqueue:(OneTimeWorkRequest)->Unit={WorkManager.getInstance(context).enqueue(it);Unit}){
        if(WatcherProcess.dispatch(context,"resume"))return
        check(enabled(context)){"AUTOMATION_DISABLED"}
        val state=WatcherScanStatus.read(context)
        check(state.phase!="STOPPED"){"SCAN_STOPPED_BY_USER"}
        check(!(state.phase in setOf("DONE","PARTIAL")&&state.total>0&&state.done>=state.total)){"SCAN_ALREADY_FINISHED"}
        WatcherScanSchedule.start(context)
        check(preferences(context).edit().remove("auth_pause_slot").commit())
        // Preserve the pending manual cycle and every durable source receipt.
        enqueue(WatcherProcess.request(context)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .addTag(CONTINUATION_TAG).build())
        preferences(context).edit().remove("continuation_at").apply()
        WatcherScanStatus.resume(context)
    }
    fun schedule(context:Context)=AutomationPolicy.decode(preferences(context).getString("scan_minutes",null))
    fun saveSchedule(context:Context,minutes:List<Int>){
        val value=AutomationPolicy.encode(minutes)
        check(preferences(context).edit().putString("scan_minutes",value)
            .putLong("schedule_since",System.currentTimeMillis()).remove("completed_slot").commit())
        if(WatcherProcess.dispatch(context,"reschedule"))return
        WorkManager.getInstance(context).cancelAllWorkByTag(WINDOW_TAG)
        if(enabled(context))scheduleNext(context)
    }
    fun scheduleNext(context:Context){
        if(WatcherProcess.dispatch(context,"schedule"))return
        if(!enabled(context))return
        WatcherScanSchedule.next(context)
        val now=Instant.now();val at=AutomationPolicy.next(now,ZoneId.systemDefault(),schedule(context))
        val work=WatcherProcess.request(context)
            .setInitialDelay((at.toEpochMilli()-now.toEpochMilli()).coerceAtLeast(0),TimeUnit.MILLISECONDS)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .addTag(WINDOW_TAG).build()
        WorkManager.getInstance(context).enqueueUniqueWork("watcher-window-"+at.toEpochMilli(),ExistingWorkPolicy.KEEP,work)
    }
    fun configure(context:Context,enabled:Boolean){
        if(WatcherProcess.dispatch(context,if(enabled)"enable"else"disable"))return
        check(preferences(context).edit().putBoolean("enabled",enabled).commit())
        val manager=WorkManager.getInstance(context)
        if(enabled){
            // Persistent calendar work plus a cheap watchdog to recover reboot/time-zone/network changes.
            val work=PeriodicWorkRequest.Builder(RemoteWatcherWorker::class.java,15,TimeUnit.MINUTES).setInputData(WatcherProcess.workData(context))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
            manager.cancelUniqueWork("watcher-calendar-v1")
            manager.enqueueUniquePeriodicWork("watcher-calendar-v2",ExistingPeriodicWorkPolicy.KEEP,work)
            scheduleNext(context);retry(context)
        }else{
            WatcherScanSchedule.cancel(context)
            WatcherScanStatus.quiet(context)
            manager.cancelUniqueWork("watcher-calendar-v1");manager.cancelUniqueWork("watcher-calendar-v2");manager.cancelUniqueWork("watcher-retry-v1")
            manager.cancelUniqueWork("watcher-background-kick-v2");manager.cancelAllWorkByTag(WINDOW_TAG)
            manager.cancelUniqueWork(CONTINUATION_TAG);manager.cancelAllWorkByTag(CONTINUATION_TAG)
            manager.cancelUniqueWork(RECOVERY_WORK)
            preferences(context).edit().remove("continuation_at").apply()
        }
    }
    fun retry(context:Context){
        if(WatcherProcess.dispatch(context,"retry"))return
        WorkManager.getInstance(context).enqueueUniqueWork("watcher-retry-v1",ExistingWorkPolicy.KEEP,
            WatcherProcess.request(context).setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build())
    }
    /** Called after the UI is paused: an immediate foreground attempt can no longer be silently consumed. */
    fun onBackground(context:Context){
        if(WatcherProcess.dispatch(context,"kick"))return
        if(!enabled(context))return
        WatcherScanSchedule.start(context)
        WorkManager.getInstance(context).enqueueUniqueWork("watcher-background-kick-v2",ExistingWorkPolicy.APPEND_OR_REPLACE,
            WatcherProcess.request(context).setInitialDelay(2,TimeUnit.SECONDS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build())
    }
    fun requestScan(context:Context){
        check(enabled(context)){"AUTOMATION_DISABLED"}
        val request=java.util.UUID.randomUUID().toString()
        check(preferences(context).edit().remove("auth_pause_slot").putString("requested_scan",request).putString(ManualScanHandoff.KEY,request).commit())
        WatcherScanStatus.request(context)
        onBackground(context)
    }
    fun errorCode(error:Exception):String = when(error.javaClass.simpleName){
        "TimeoutCancellationException"->"SOURCE_TIMEOUT"
        "ForegroundServiceStartNotAllowedException"->"ANDROID_FOREGROUND_START_DENIED"
        "SecurityException"->"ANDROID_PERMISSION_DENIED"
        "SocketTimeoutException"->"NETWORK_TIMEOUT"
        "UnknownHostException"->"NETWORK_UNAVAILABLE"
        else->error.message?.takeIf{it.matches(Regex("[A-Z0-9_]{1,60}"))}?:"AUTOMATION_ERROR"
    }

}

open class WatcherAutomationWorker(context:Context,parameters:WorkerParameters):CoroutineWorker(context,parameters) {
    private val runner:WatcherScanRun by lazy { object:WatcherScanRun(applicationContext,id){
        override fun appWindowsVisible()=this@WatcherAutomationWorker.appWindowsVisible()
        override fun manualBackgroundReady()=this@WatcherAutomationWorker.manualBackgroundReady()
        override fun interruptionReason()=this@WatcherAutomationWorker.interruptionReason()
        override fun scheduleFuture(context:Context)=this@WatcherAutomationWorker.scheduleFuture(context)
        override fun recoverInterrupted(context:Context)=this@WatcherAutomationWorker.recoverInterrupted(context)
        override fun continueScan(context:Context)=this@WatcherAutomationWorker.continueScan(context)
        override fun sourceTimeoutMs(remaining:Long)=this@WatcherAutomationWorker.sourceTimeoutMs(remaining)
        override fun credentials(context:Context)=this@WatcherAutomationWorker.credentials(context)
        override fun send(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item)=this@WatcherAutomationWorker.send(credentials,item)
        override fun sendReport(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item)=this@WatcherAutomationWorker.sendReport(credentials,item)
        override fun groups(credentials:WatcherLink.Credentials)=this@WatcherAutomationWorker.groups(credentials)
        override suspend fun scan(group:WatcherGroup,progress:(String)->Unit)=this@WatcherAutomationWorker.scan(group,progress)
    }}
    internal open fun appWindowsVisible()=RenderComparisonVisibility.hasStartedActivity
    internal open fun manualBackgroundReady()=runner.defaultManualBackgroundReady()
    internal open fun interruptionReason()=stopReason
    internal open fun scheduleFuture(context:Context)=WatcherAutomation.scheduleNext(context)
    internal open fun recoverInterrupted(context:Context)=WatcherAutomation.recoverInterrupted(context)
    internal open fun continueScan(context:Context)=WatcherAutomation.continuation(context)
    internal open fun sourceTimeoutMs(remaining:Long)=minOf(175_000L,(remaining-30_000L).coerceAtLeast(1L))
    internal open fun credentials(context:Context)=WatcherLink.load(context)
    internal open fun send(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item)=WatcherUpload.send(credentials,item)
    internal open fun sendReport(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item)=WatcherUpload.report(credentials,item)
    internal open fun groups(credentials:WatcherLink.Credentials)=WatcherLink.sources(credentials,verifyDevice=true)
    internal open suspend fun scan(group:WatcherGroup,progress:(String)->Unit)=runner.defaultScan(group,progress)
    override suspend fun doWork():Result {
        if(!WatcherProcess.scanner&&javaClass==WatcherAutomationWorker::class.java){WatcherAutomation.onBackground(applicationContext);return Result.success()}
        return runner.doWork()
    }
}
