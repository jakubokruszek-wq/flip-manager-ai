package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.work.ListenableWorker
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ScanProcessRecoveryInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private fun shell(command:String){val fd=androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(command);android.os.ParcelFileDescriptor.AutoCloseInputStream(fd).use{it.readBytes()}}
    private fun restore(p:android.content.SharedPreferences,values:Map<String,*>){p.edit().clear().apply{for((k,v)in values)when(v){is String->putString(k,v);is Boolean->putBoolean(k,v);is Int->putInt(k,v);is Long->putLong(k,v)}}.commit()}
    @Test fun watchdogRestartsKilledEngineWithoutOpeningAppAndKeepsFirstImage()=runBlocking {
        val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap()
        val status=context.getSharedPreferences("watcher-scan-status-v1",Context.MODE_PRIVATE);val statusBackup=status.all.toMap()
        val oldFixture=GeckoHost.fixtureRuntimeAllowed
        val path="/groups/$FIXTURE_GROUP_ID/"
        val server=LoopbackFixtureServer(pages=mapOf(path to "desktop-green-sale-posters")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
        var scenario:ActivityScenario<PocActivity>?=null
        try{
            shell("appops set ${context.packageName} SCHEDULE_EXACT_ALARM allow")
            val nonce=java.util.UUID.randomUUID().toString()
            prefs.edit().putBoolean("enabled",true).putBoolean(WatcherScanSchedule.ACCEPTANCE,true).putBoolean("scheduled_fixture_recover",true)
                .putString(RemoteEngineFixture.NONCE,nonce).putString("scheduled_fixture_url","http://127.0.0.1:${server.port}$path")
                .remove("requested_scan").remove(ManualScanHandoff.KEY)
                .putString("scan_minutes",AutomationPolicy.encode(listOf(java.time.LocalTime.now().plusHours(1).let{it.hour*60+it.minute})))
                .putInt("engine_fixture_go",1).putInt("recovery_fixture_stage",0).putBoolean("recovery_fixture_first_done",false)
                .putInt("recovery_fixture_first_reads",0).remove("recovery_fixture_resumed_at").putBoolean("scheduled_fixture_done",false).commit()
            GeckoHost.fixtureRuntimeAllowed=false
            scenario=ActivityScenario.launch(PocActivity::class.java)
            assertTrue(WatcherScanSchedule.start(context))
            withTimeout(150000){while(prefs.getInt("recovery_fixture_stage",0)<2)delay(100)}
            val firstPid=prefs.getInt("recovery_fixture_first_pid",0);assertTrue(firstPid>0)
            assertTrue(prefs.getInt("recovery_fixture_first_photos",0)>0)
            val owner=checkNotNull(prefs.getString("alarm_recovery_owner",null))
            checkNotNull(scenario).moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            // onPause legitimately kicks automation; let that already-running
            // service consume the intent before simulating an abrupt death.
            delay(1500)
            shell("input keyevent 223")
            // Same production alarm/receiver/service path; shorten only its test deadline.
            WatcherScanSchedule.watchdog(context,owner,10_000)
            val armed=prefs.getLong("alarm_recovery_at",0);assertTrue(armed>System.currentTimeMillis())
            shell("run-as ${context.packageName} kill -9 $firstPid")
            prefs.edit().putInt("engine_fixture_go",2).commit()
            try{withTimeout(180000){while(!prefs.getBoolean("scheduled_fixture_done",false))delay(100)}}catch(e:TimeoutCancellationException){throw AssertionError("Recovery alarm=$armed, fired=${prefs.getLong("alarm_recovery_triggered_at",0)}, start=${prefs.getString("foreground_start_error",null)}, run=${prefs.getString("foreground_run_error",null)}",e)}
            assertTrue(prefs.getLong("alarm_recovery_triggered_at",0)>=armed)
            assertNotEquals(firstPid,prefs.getInt("recovery_fixture_second_pid",0))
            assertTrue("Only the due recovery alarm starts the replacement foreground service",prefs.getLong("recovery_fixture_resumed_at",0)>=armed)
            assertEquals("First completed capture was not replayed",1,prefs.getInt("recovery_fixture_first_reads",0))
            assertTrue(prefs.getInt("scheduled_fixture_photos",0)>0);assertTrue(prefs.getInt("scheduled_fixture_frames",0)>0)
            withTimeout(5000){while(prefs.getLong("foreground_heartbeat",0)>0)delay(50)}
            assertEquals("A completed cycle removes its recovery alarm",0L,prefs.getLong("alarm_recovery_at",0))
        }finally{
            prefs.edit().putBoolean("enabled",false).commit();WatcherScanSchedule.cancel(context)
            scenario?.close();GeckoHost.fixtureRuntimeAllowed=oldFixture
            restore(prefs,backup);restore(status,statusBackup);shell("input keyevent 224");server.close()
        }
    }
    @Test fun staleOwnerCannotCancelANewerAlarmAndUserStopPreventsItsDelivery(){
        val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap()
        val status=context.getSharedPreferences("watcher-scan-status-v1",Context.MODE_PRIVATE);val statusBackup=status.all.toMap()
        try{
            val owner=java.util.UUID.randomUUID().toString();val at=System.currentTimeMillis()-1000
            prefs.edit().putBoolean("enabled",true).putString("alarm_recovery_owner",owner).putLong("alarm_recovery_at",at).commit()
            WatcherScanSchedule.cancelWatchdog(context,java.util.UUID.randomUUID().toString())
            assertEquals(at,prefs.getLong("alarm_recovery_at",0))
            WatcherScanStatus.userStopped(context)
            WatcherScanAlarmReceiver().onReceive(context,android.content.Intent(context,WatcherScanAlarmReceiver::class.java).setAction(WatcherScanSchedule.WATCHDOG).putExtra("at",at))
            assertEquals(0L,prefs.getLong("alarm_recovery_at",0))
            assertEquals("STOPPED",WatcherScanStatus.read(context).phase)
        }finally{restore(prefs,backup);restore(status,statusBackup)}
    }
    @Test fun fortyCompletedReceiptsSurviveInterruptionAndOnlyLastTenAreScanned()=runBlocking {
        val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap();val visible=WatcherAutomation.uiVisible
        val oldGroups=WatcherGroups.active.toList();val catalog=context.getSharedPreferences("gecko_poc",Context.MODE_PRIVATE);val oldCatalog=catalog.getString("watcher_active_groups",null)
        val groups=(1..50).map{WatcherGroup((990000000000000L+it).toString(),"Recovery source $it")}
        val credentials=WatcherLink.Credentials(java.util.UUID.randomUUID().toString(),"fixture-unused")
        var interrupt=true;val calls=mutableListOf<String>()
        try{
            context.deleteDatabase("watcher-outbox-v1.db")
            prefs.edit().putBoolean("enabled",true).putLong("schedule_since",0).putString("requested_scan",java.util.UUID.randomUUID().toString()).commit()
            WatcherAutomation.uiVisible=false
            fun runner()=object:WatcherScanRun(context){
                override fun appWindowsVisible()=false
                override fun manualBackgroundReady()=true
                override fun credentials(context:Context)=credentials
                override fun groups(credentials:WatcherLink.Credentials)=groups
                override fun sendReport(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item){}
                override fun scheduleFuture(context:Context){}
                override fun recoverInterrupted(context:Context){}
                override fun continueScan(context:Context){}
                override suspend fun scan(group:WatcherGroup,progress:(String)->Unit):SavedResult {
                    if(group==groups[40]&&interrupt){interrupt=false;throw CancellationException("fixture interrupted after forty receipts")}
                    calls.add(group.key)
                    val row=DesktopRow("550000000000099",group.url+"posts/550000000000099/","DOM",null,"NONE",null,null,null,null,null,"OTHER",false,0,"INTENT")
                    return SavedResult(System.currentTimeMillis(),listOf(row),emptyList(),emptyList(),captureStats=DesktopProtocol.emptyStats()+mapOf("pageVisible" to 1,"scrollMoves" to 1))
                }
            }
            try{runner().doWork();fail("Expected interruption")}catch(_:CancellationException){}
            val slot=checkNotNull(prefs.getString("capture_cycle",null))
            WatcherOutbox(context).use{assertEquals(40,it.scannedSources(slot).size)}
            assertEquals(ListenableWorker.Result.success(),runner().doWork())
            assertEquals(groups.map{it.key},calls)
            WatcherOutbox(context).use{assertEquals(50,it.scannedSources(slot).size)}
        }finally{
            WatcherAutomation.uiVisible=visible;WatcherSources.setActive(oldGroups)
            catalog.edit().apply{if(oldCatalog==null)remove("watcher_active_groups")else putString("watcher_active_groups",oldCatalog)}.commit();restore(prefs,backup)
        }
    }
}
