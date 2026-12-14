package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import java.time.Instant
import java.time.ZoneId

/** User-granted exact alarm starts the opted-in foreground scan; WorkManager remains fallback. */
internal object WatcherScanSchedule {
    const val WINDOW="watcher.scheduled.scan"
    const val RETRY="watcher.retry.scan"
    const val WATCHDOG="watcher.recover.scan"
    const val ACCEPTANCE="scheduled_native_acceptance"
    private fun fixtureBlocked(c:Context)=GeckoHost.fixtureRuntimeAllowed&&!WatcherAutomation.preferences(c).getBoolean(ACCEPTANCE,false)
    private fun alarms(c:Context)=c.getSystemService(AlarmManager::class.java)
    fun exactAllowed(c:Context)=Build.VERSION.SDK_INT<31||alarms(c).canScheduleExactAlarms()
    private fun key(action:String)=when(action){WINDOW->"alarm_window_at";WATCHDOG->"alarm_recovery_at";else->"alarm_retry_at"}
    private fun operation(c:Context,action:String,at:Long)=PendingIntent.getBroadcast(c,when(action){WINDOW->13801;WATCHDOG->13903;else->13802},
        Intent(c,WatcherScanAlarmReceiver::class.java).setAction(action).putExtra("at",at),PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    fun next(c:Context){
        if(!WatcherAutomation.enabled(c)||fixtureBlocked(c))return
        val at=AutomationPolicy.next(Instant.now(),ZoneId.systemDefault(),WatcherAutomation.schedule(c)).toEpochMilli()
        install(c,WINDOW,at)
    }
    fun retry(c:Context,delayMs:Long=60_000L){
        if(WatcherProcess.scanner){WatcherProcess.call(c,"work",android.os.Bundle().apply{putString("action","alarmRetry");putLong("delay",delayMs)});return}
        if(WatcherAutomation.enabled(c))install(c,RETRY,System.currentTimeMillis()+delayMs.coerceIn(15_000L,15*60_000L))
    }
    fun watchdog(c:Context,owner:String,delayMs:Long=ScanRecoveryPolicy.LEASE_MS){
        require(java.util.UUID.fromString(owner).toString()==owner)
        if(WatcherProcess.scanner){WatcherProcess.call(c,"work",android.os.Bundle().apply{putString("action","alarmWatchdog");putString("owner",owner)});return}
        if(!WatcherAutomation.enabled(c)||fixtureBlocked(c))return
        val prefs=WatcherAutomation.preferences(c)
        if(prefs.getString("alarm_recovery_owner",null)!=owner)prefs.edit().putString("alarm_recovery_owner",owner).putLong("alarm_recovery_since",System.currentTimeMillis()).commit()
        install(c,WATCHDOG,System.currentTimeMillis()+delayMs.coerceIn(1000L,ScanRecoveryPolicy.LEASE_MS))
    }
    fun cancelWatchdog(c:Context,owner:String?=WatcherAutomation.preferences(c).getString("alarm_recovery_owner",null)){
        if(owner==null)return
        if(WatcherProcess.scanner){WatcherProcess.call(c,"work",android.os.Bundle().apply{putString("action","cancelAlarmWatchdog");putString("owner",owner)});return}
        val prefs=WatcherAutomation.preferences(c)
        if(prefs.getString("alarm_recovery_owner",null)!=owner)return
        alarms(c).cancel(operation(c,WATCHDOG,0))
        prefs.edit().remove("alarm_recovery_owner").remove("alarm_recovery_since").remove("alarm_recovery_at").commit()
    }
    private fun install(c:Context,action:String,at:Long){
        val exact=exactAllowed(c);val operation=operation(c,action,at)
        try{if(exact)alarms(c).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,operation) else alarms(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,operation)}
        catch(_:SecurityException){alarms(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,operation)}
        WatcherAutomation.preferences(c).edit().putLong(key(action),at).putBoolean("alarm_exact",exactAllowed(c)).commit()
    }
    fun accepts(c:Context,action:String?,at:Long):Boolean=WatcherAutomation.enabled(c)&&action in setOf(WINDOW,RETRY,WATCHDOG)&&at>0&&
        WatcherAutomation.preferences(c).getLong(key(action!!),0)==at&&System.currentTimeMillis()>=at
    fun start(c:Context):Boolean{
        if(!WatcherAutomation.enabled(c)||fixtureBlocked(c))return false
        return try{c.startForegroundService(Intent(c,WatcherScanService::class.java));WatcherAutomation.preferences(c).edit().remove("foreground_start_error").commit();true}
        catch(e:Exception){WatcherAutomation.preferences(c).edit().putString("foreground_start_error",e.javaClass.simpleName.take(80)).commit();false}
    }
    fun cancel(c:Context){cancelWatchdog(c);alarms(c).cancel(operation(c,WINDOW,0));alarms(c).cancel(operation(c,RETRY,0));c.stopService(Intent(c,WatcherScanService::class.java));WatcherAutomation.preferences(c).edit().remove("alarm_window_at").remove("alarm_retry_at").commit()}
}
class WatcherScanAlarmReceiver:BroadcastReceiver(){
    override fun onReceive(context:Context,intent:Intent){
        if(intent.action in setOf(Intent.ACTION_BOOT_COMPLETED,Intent.ACTION_TIME_CHANGED,Intent.ACTION_TIMEZONE_CHANGED,AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED)){
            // Boot only restores the plan; Android 15 prohibits dataSync FGS startup directly from boot.
            if(WatcherAutomation.enabled(context)){
                WatcherAutomation.scheduleNext(context)
                val owner=WatcherAutomation.preferences(context).getString("alarm_recovery_owner",null)
                if(owner!=null&&ScanRecoveryPolicy.needed(WatcherScanStatus.read(context),true,WatcherAutomation.preferences(context).getLong("alarm_recovery_since",0)))WatcherScanSchedule.watchdog(context,owner)
            }
            return
        }
        if(!WatcherScanSchedule.accepts(context,intent.action,intent.getLongExtra("at",0)))return
        if(intent.action==WatcherScanSchedule.WATCHDOG){
            val prefs=WatcherAutomation.preferences(context)
            val owner=prefs.getString("alarm_recovery_owner",null)?:return
            if(!ScanRecoveryPolicy.needed(WatcherScanStatus.read(context),WatcherAutomation.enabled(context),prefs.getLong("alarm_recovery_since",0))){WatcherScanSchedule.cancelWatchdog(context,owner);return}
            // Re-arm BEFORE attempting process startup, including Android denial.
            WatcherScanSchedule.watchdog(context,owner)
            prefs.edit().putLong("alarm_recovery_triggered_at",System.currentTimeMillis()).commit()
        }
        WatcherAutomation.preferences(context).edit().putLong("alarm_triggered_at",System.currentTimeMillis()).commit()
        WatcherScanSchedule.next(context)
        if(!WatcherScanSchedule.start(context))WatcherAutomation.retry(context)
    }
}
