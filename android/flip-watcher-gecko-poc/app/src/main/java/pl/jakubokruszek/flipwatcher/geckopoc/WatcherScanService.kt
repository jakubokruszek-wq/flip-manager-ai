package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Network
import java.util.concurrent.atomic.AtomicLong
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.work.ListenableWorker
import androidx.work.WorkInfo
import kotlinx.coroutines.*

/** Continuous opted-in dataSync work; never relies on a long-running WorkManager quota. */
class WatcherScanService:Service(){
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.IO)
    private var job:Job?=null
    private val recoveryOwner=java.util.UUID.randomUUID().toString()
    private var owned=false
    private var reason=-256
    private var wake:PowerManager.WakeLock?=null
    private val networkEvents=AtomicLong()
    private var observing=false
    private val connectivity by lazy{getSystemService(ConnectivityManager::class.java)}
    private val callback=object:ConnectivityManager.NetworkCallback(){
        override fun onLost(network:Network){networkEvents.incrementAndGet()}
        override fun onCapabilitiesChanged(network:Network,capabilities:NetworkCapabilities){if(!capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED))networkEvents.incrementAndGet()}
    }
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        WatcherAutomation.preferences(this).edit().putLong("foreground_entered_at",System.currentTimeMillis()).commit()
        if(job!=null&&job?.isCompleted!=true)return START_NOT_STICKY
        if(!WatcherAutomation.enabled(this)){stopSelf(startId);return START_NOT_STICKY}
        try{
            val notification=WatcherScanStatus.foregroundNotification(this)
            if(Build.VERSION.SDK_INT>=29)startForeground(WatcherScanStatus.NOTICE,notification,ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)else startForeground(WatcherScanStatus.NOTICE,notification)
            check(WatcherProcess.scanner)
            owned=WatcherEngineLifecycle.beginWork()
            if(!owned){WatcherScanSchedule.retry(this,15_000);stopForeground(STOP_FOREGROUND_DETACH);stopSelf(startId);return START_NOT_STICKY}
            WatcherScanSchedule.watchdog(this,recoveryOwner)
            running=true
            connectivity.registerDefaultNetworkCallback(callback);observing=true
            renewWakeLock()
            job=scope.launch {
                val beat=launch{while(isActive){WatcherAutomation.preferences(this@WatcherScanService).edit().putLong("foreground_heartbeat",System.currentTimeMillis()).apply();delay(5000)}}
                var finishedNormally=false
                try{
                    val prefs=WatcherAutomation.preferences(this@WatcherScanService)
                    if(prefs.getBoolean(WatcherScanSchedule.ACCEPTANCE,false)){
                        if(prefs.getBoolean("scheduled_fixture_recover",false)){
                            ScheduledRecoveryFixture.run(this@WatcherScanService)
                            finishedNormally=true
                            return@launch
                        }
                        val input=androidx.work.Data.Builder().putString(RemoteEngineFixture.NONCE,prefs.getString(RemoteEngineFixture.NONCE,null)).putString("fixture_url",prefs.getString("scheduled_fixture_url",null)).build()
                        val result=RemoteEngineFixture.run(this@WatcherScanService,input) as? ListenableWorker.Result.Success?:error("SCHEDULE_FIXTURE_FAILED")
                        prefs.edit().putInt("scheduled_fixture_photos",result.outputData.getInt("secondPhotos",0)).putInt("scheduled_fixture_frames",result.outputData.getInt("secondFrames",0)).putBoolean("scheduled_fixture_done",true).commit()
                        finishedNormally=true
                        return@launch
                    }
                    // A finite safety cap stays below Android's dataSync daily allowance; onTimeout still wins.
                    withTimeout(5*60*60_000L){
                        var retries=0
                        while(isActive&&WatcherAutomation.enabled(this@WatcherScanService)){
                            var again=false
                            val requestBefore=prefs.getString("requested_scan",null)
                            WatcherScanSchedule.watchdog(this@WatcherScanService,recoveryOwner)
                            renewWakeLock()
                            val runner=object:WatcherScanRun(this@WatcherScanService){
                                override fun continueScan(context:android.content.Context){again=true}
                                override fun recoverInterrupted(context:android.content.Context){WatcherScanSchedule.retry(context,15*60_000L)}
                                override fun interruptionReason()=reason
                                override fun networkReady()=connected()
                                override fun networkRevision()=networkEvents.get()
                            }
                            val result=runner.doWork()
                            if(!WatcherAutomation.enabled(this@WatcherScanService))break
                            // A new UUID can already have replaced STOPPED with QUEUED.
                            // Consume that request before releasing this still-owned service.
                            val pending=prefs.getString("requested_scan",null)
                            if(pending!=null&&pending!=requestBefore){retries=0;continue}
                            if(WatcherScanStatus.read(this@WatcherScanService).phase=="STOPPED")break
                            if(again){retries=0;continue}
                            if(result !is ListenableWorker.Result.Retry){finishedNormally=true;break}
                            val state=WatcherScanStatus.read(this@WatcherScanService)
                            if(state.reason in setOf("PAIRING_REQUIRED","WATCHER_PAIRING_REQUIRED","UPLOAD_HTTP_401","UPLOAD_HTTP_403","LOGIN_REQUIRED","CAPTCHA","CHECKPOINT","AUTOMATION_DISABLED","WAITING_FOR_BACKGROUND"))break
                            if(state.reason !in setOf("NETWORK_UNAVAILABLE","NETWORK_TIMEOUT","NETWORK_DNS_UNAVAILABLE","INTERRUPTED_NETWORK","UPLOAD_RETRY")||++retries>1){WatcherScanSchedule.retry(this@WatcherScanService,5*60_000L);break}
                            // Debounce a short radio handover instead of cancelling the entire scan.
                            val restored=withTimeoutOrNull(45_000){var stable=0;while(stable<3){delay(1000);stable=if(connected())stable+1 else 0};true}==true
                            if(!restored){WatcherScanSchedule.retry(this@WatcherScanService);break}
                            delay(1000)
                        }
                    }
                }catch(e:CancellationException){throw e}
                catch(e:Exception){WatcherAutomation.preferences(this@WatcherScanService).edit().putString("foreground_run_error",WatcherAutomation.errorCode(e)).commit();WatcherScanSchedule.retry(this@WatcherScanService)}
                finally{withContext(NonCancellable){
                    beat.cancelAndJoin()
                    runCatching{if(finishedNormally||!ScanRecoveryPolicy.needed(WatcherScanStatus.read(this@WatcherScanService),WatcherAutomation.enabled(this@WatcherScanService),WatcherAutomation.preferences(this@WatcherScanService).getLong("alarm_recovery_since",0)))WatcherScanSchedule.cancelWatchdog(this@WatcherScanService,recoveryOwner)}
                    withContext(Dispatchers.Main){finish(startId)}
                }}
            }
        }catch(e:Exception){WatcherAutomation.preferences(this).edit().putString("foreground_run_error",WatcherAutomation.errorCode(e)).commit();WatcherScanSchedule.retry(this);finish(startId)}
        return START_NOT_STICKY
    }
    private fun renewWakeLock(){wake?.let{if(it.isHeld)it.release()};wake=getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"flipwatcher:scheduled-scan").apply{acquire(10*60_000L)}}
    private fun connected():Boolean=runCatching{val c=getSystemService(ConnectivityManager::class.java);c.getNetworkCapabilities(c.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)==true}.getOrDefault(false)
    private fun finish(startId:Int){
        if(observing){observing=false;runCatching{connectivity.unregisterNetworkCallback(callback)}}
        running=false;WatcherAutomation.preferences(this).edit().remove("foreground_heartbeat").commit()
        wake?.let{if(it.isHeld)it.release()};wake=null
        if(owned){owned=false;WatcherEngineLifecycle.endWork()}
        stopForeground(STOP_FOREGROUND_DETACH);stopSelf(startId)
    }
    override fun onTimeout(startId:Int,fgsType:Int){reason=WorkInfo.STOP_REASON_QUOTA;job?.cancel();stopForeground(STOP_FOREGROUND_DETACH);stopSelf(startId)}
    override fun onTimeout(startId:Int){reason=WorkInfo.STOP_REASON_TIMEOUT;job?.cancel();stopForeground(STOP_FOREGROUND_DETACH);stopSelf(startId)}
    override fun onDestroy(){scope.cancel();if(job==null||job?.isCompleted==true)finish(0);super.onDestroy()}
    companion object{@Volatile var running=false;private set}
}
