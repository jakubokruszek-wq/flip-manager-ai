package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.work.ListenableWorker
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ScheduledScanInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private fun shell(command:String){val fd=androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(command);android.os.ParcelFileDescriptor.AutoCloseInputStream(fd).use{it.readBytes()}}
    @Test fun exactAlarmWithScreenOffStartsForegroundEngineAndSavesActualImages()=runBlocking {
        val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap()
        val path="/groups/$FIXTURE_GROUP_ID/"
        val server=LoopbackFixtureServer(pages=mapOf(path to "desktop-green-sale-posters")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
        val nonce=java.util.UUID.randomUUID().toString()
        try{
            shell("appops set ${context.packageName} SCHEDULE_EXACT_ALARM allow")
            assertTrue(context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms())
            prefs.edit().putBoolean("enabled",true).putBoolean(WatcherScanSchedule.ACCEPTANCE,true).putString(RemoteEngineFixture.NONCE,nonce)
                .putString("scheduled_fixture_url","http://127.0.0.1:${server.port}$path").putInt("engine_fixture_go",2).putInt("engine_fixture_stage",0).putBoolean("scheduled_fixture_done",false).commit()
            // Exercise the real configured slot. A permission-change broadcast may
            // legitimately reschedule it; it must calculate this same slot.
            val target=java.time.ZonedDateTime.now().plusSeconds(30).plusMinutes(1).withSecond(0).withNano(0)
            WatcherAutomation.saveSchedule(context,listOf(target.hour*60+target.minute))
            WatcherScanSchedule.next(context)
            val at=prefs.getLong("alarm_window_at",0)
            assertTrue("Production next slot is imminent",at-System.currentTimeMillis() in 1..90_000)
            shell("input keyevent 223")
            try{withTimeout(360000){while(!prefs.getBoolean("scheduled_fixture_done",false))delay(100)}}catch(e:TimeoutCancellationException){throw AssertionError("minutes=${prefs.getString("scan_minutes",null)}, acceptance=${prefs.getBoolean(WatcherScanSchedule.ACCEPTANCE,false)}, enabled=${WatcherAutomation.enabled(context)}, alarm=${prefs.getLong("alarm_triggered_at",0)}, planned=${prefs.getLong("alarm_window_at",0)}, entered=${prefs.getLong("foreground_entered_at",0)}, heartbeat=${prefs.getLong("foreground_heartbeat",0)}, stage=${prefs.getInt("engine_fixture_stage",0)}, startError=${prefs.getString("foreground_start_error",null)}, runError=${prefs.getString("foreground_run_error",null)}",e)}
            assertTrue("Alarm actually fired without opening the dashboard",prefs.getLong("alarm_triggered_at",0)>=at)
            assertTrue("Actual own image bytes saved",prefs.getInt("scheduled_fixture_photos",0)>0)
            assertTrue("Actual Gecko frames rendered",prefs.getInt("scheduled_fixture_frames",0)>0)
            withTimeout(5000){while(prefs.getLong("foreground_heartbeat",0)>0)delay(50)}
        }finally{
            prefs.edit().putBoolean("enabled",false).commit();WatcherScanSchedule.cancel(context)
            prefs.edit().clear().apply{for((k,v)in backup)when(v){is String->putString(k,v);is Boolean->putBoolean(k,v);is Int->putInt(k,v);is Long->putLong(k,v)}}.commit()
            shell("input keyevent 224");server.close()
        }
    }
    @Test fun staleEarlyAndDisabledAlarmsNeverLaunchAnotherScan(){
        val prefs=WatcherAutomation.preferences(context);val enabled=prefs.getBoolean("enabled",false);val old=prefs.getLong("alarm_window_at",0)
        try{
            val past=System.currentTimeMillis()-1000
            prefs.edit().putBoolean("enabled",true).putLong("alarm_window_at",past).commit()
            assertTrue(WatcherScanSchedule.accepts(context,WatcherScanSchedule.WINDOW,past))
            assertFalse(WatcherScanSchedule.accepts(context,WatcherScanSchedule.WINDOW,past-1000))
            prefs.edit().putLong("alarm_window_at",past+60_000).commit()
            assertFalse(WatcherScanSchedule.accepts(context,WatcherScanSchedule.WINDOW,past+60_000))
            prefs.edit().putBoolean("enabled",false).putLong("alarm_window_at",past).commit()
            assertFalse(WatcherScanSchedule.accepts(context,WatcherScanSchedule.WINDOW,past))
        }finally{prefs.edit().putBoolean("enabled",enabled).putLong("alarm_window_at",old).commit()}
    }
    @Test fun briefOfflineStateKeepsCompletedReceiptsAndContinuesFirstUnfinishedSource()=verifyNetworkResume(false)
    @Test fun recoveredRadioHandoverRetriesLoadFailureWithoutClosingSource()=verifyNetworkResume(true)
    private fun verifyNetworkResume(handover:Boolean)=runBlocking {
        val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap();val visible=WatcherAutomation.uiVisible
        val oldGroups=WatcherGroups.active.toList();val catalog=context.getSharedPreferences("gecko_poc",Context.MODE_PRIVATE);val oldCatalog=catalog.getString("watcher_active_groups",null)
        val device=java.util.UUID.randomUUID().toString();val token=WatcherLink.Credentials(device,"fixture-unused")
        val groups=WatcherGroups.configured.take(2);var network=true;var revision=0L;var fail=handover;val calls=mutableListOf<String>()
        try{
            context.deleteDatabase("watcher-outbox-v1.db")
            prefs.edit().putBoolean("enabled",true).putLong("schedule_since",0).putString("requested_scan",java.util.UUID.randomUUID().toString()).commit()
            WatcherAutomation.uiVisible=false
            fun runner()=object:WatcherScanRun(context){
                override fun networkReady()=network
                override fun networkRevision()=revision
                override fun appWindowsVisible()=false
                override fun manualBackgroundReady()=true
                override fun credentials(context:Context)=token
                override fun groups(credentials:WatcherLink.Credentials)=groups
                override fun send(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item)="fixture-receipt"
                override fun sendReport(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item){}
                override fun scheduleFuture(context:Context){}
                override fun continueScan(context:Context){}
                override suspend fun scan(group:WatcherGroup,progress:(String)->Unit):SavedResult {
                    calls.add(group.key)
                    if(group==groups.first()&&!handover)network=false
                    if(group==groups.last()&&fail){fail=false;revision++;throw IllegalStateException("GROUP_LOAD_ERROR_C7_E55")}
                    return SavedResult(System.currentTimeMillis(),listOf(DesktopRow("550000000000123",group.url+"posts/550000000000123/","DOM",319000.0,"EXPLICIT_TOTAL",42.0,2,null,null,null,"SELL_PROPERTY",true,0)),emptyList(),emptyList(),postTexts=mapOf("550000000000123" to "Sprzedam mieszkanie Łódź 42m2 cena 319000 zł"),captureStats=DesktopProtocol.emptyStats()+mapOf("pageVisible" to 1,"scrollMoves" to 1))
                }
            }
            assertTrue(runner().doWork() is ListenableWorker.Result.Retry)
            assertEquals(if(handover)listOf(groups.first().key,groups.last().key)else listOf(groups.first().key),calls)
            val slot=checkNotNull(prefs.getString("capture_cycle",null))
            WatcherOutbox(context).use{assertTrue(it.scanned(slot,groups.first().key));assertFalse(it.scanned(slot,groups.last().key))}
            network=true
            runner().doWork()
            assertEquals(if(handover)listOf(groups.first().key,groups.last().key,groups.last().key)else listOf(groups.first().key,groups.last().key),calls)
            WatcherOutbox(context).use{assertTrue(it.scanned(slot,groups.last().key))}
        }finally{WatcherAutomation.uiVisible=visible;WatcherSources.setActive(oldGroups);catalog.edit().apply{if(oldCatalog==null)remove("watcher_active_groups")else putString("watcher_active_groups",oldCatalog)}.commit();prefs.edit().clear().apply{for((k,v)in backup)when(v){is String->putString(k,v);is Boolean->putBoolean(k,v);is Int->putInt(k,v);is Long->putLong(k,v)}}.commit()}
    }
}
