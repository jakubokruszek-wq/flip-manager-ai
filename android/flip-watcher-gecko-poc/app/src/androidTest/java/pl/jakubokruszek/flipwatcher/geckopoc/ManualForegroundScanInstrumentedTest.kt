package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ManualForegroundScanInstrumentedTest {
 private val context:Context=ApplicationProvider.getApplicationContext()
 private fun restore(values:Map<String,*>) {
  val edit=WatcherAutomation.preferences(context).edit().clear()
  for((k,v)in values)when(v){is String->edit.putString(k,v);is Boolean->edit.putBoolean(k,v);is Long->edit.putLong(k,v);is Int->edit.putInt(k,v)}
  edit.commit()
 }
 @Test fun visibleManualWindowCapturesOwnPhotoAndPausesOnHomeWithoutReusingOldWindowGrant()=runBlocking {
  val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap()
  val token=java.util.UUID.randomUUID().toString()
  val path="/groups/$FIXTURE_GROUP_ID/"
  val server=LoopbackFixtureServer(pages=mapOf(path to "desktop-green-sale-posters")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
  try {
   // Disabled automation prevents real WorkManager/network work; the real reader runs explicitly below.
   prefs.edit().putBoolean("enabled",false).putString("requested_scan",token).putString(ManualForegroundScan.KEY,token).commit()
   ActivityScenario.launch(ScanStatusActivity::class.java).use { scenario->
    withTimeout(10000){while(!ManualForegroundScan.ready(token,ManualForegroundScan.epoch))delay(50)}
    val firstEpoch=ManualForegroundScan.epoch
    val result=BackgroundWatcherScan(context).runFixture("http://127.0.0.1:${server.port}$path",alive={ManualForegroundScan.ready(token,firstEpoch)})
    assertTrue("Visible manual scan must actually read offers",result.rows.isNotEmpty())
    assertTrue("Visible manual scan must save an owned photo",result.photos.isNotEmpty())
    assertTrue((result.captureStats["groupRenderedFrames"]?:0)>0)
    scenario.moveToState(Lifecycle.State.CREATED)
    assertFalse(ManualForegroundScan.ready(token,firstEpoch))
    scenario.moveToState(Lifecycle.State.RESUMED)
    withTimeout(10000){while(!ManualForegroundScan.ready(token,ManualForegroundScan.epoch))delay(50)}
    assertFalse("A retired reader cannot regain its old window grant",ManualForegroundScan.ready(token,firstEpoch))
    assertFalse(ManualForegroundScan.ready(java.util.UUID.randomUUID().toString(),ManualForegroundScan.epoch))
    val resumedEpoch=ManualForegroundScan.epoch
    val resumed=BackgroundWatcherScan(context).runFixture("http://127.0.0.1:${server.port}$path",alive={ManualForegroundScan.ready(token,resumedEpoch)})
    assertTrue("Warm runtime must capture again after Home and UI return",resumed.photos.isNotEmpty())
    assertEquals(token,prefs.getString("requested_scan",null))
   }
   assertFalse(ManualForegroundScan.ready(token,ManualForegroundScan.epoch))
  }finally{server.close();restore(backup)}
 }
 @Test fun foregroundWorkerWaitsWithoutClosingSourceThenResumesSameCycleAndScheduledWorkIgnoresStaleMarker()=runBlocking {
  val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap();val visible=WatcherAutomation.uiVisible
  val credentials=WatcherLink.Credentials("12345678-1234-1234-1234-123456789012","fixture-unused-credential")
  val group=WatcherGroups.configured.first();val token=java.util.UUID.randomUUID().toString();var ready=false;var calls=0;var interrupt=false
  val oldGroups=WatcherGroups.active.toList();val catalog=context.getSharedPreferences("gecko_poc",Context.MODE_PRIVATE);val oldCatalog=catalog.getString("watcher_active_groups",null)
  val factory=object:androidx.work.WorkerFactory(){
   override fun createWorker(appContext:Context,name:String,parameters:androidx.work.WorkerParameters)=object:WatcherAutomationWorker(appContext,parameters){
    override fun manualForegroundReady(token:String,epoch:Long)=ready
    override fun credentials(context:Context)=credentials
    override fun groups(credentials:WatcherLink.Credentials)=listOf(group)
    override fun sendReport(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item){}
    override suspend fun scan(group:WatcherGroup,progress:(String)->Unit):SavedResult {
     calls++
     if(interrupt){ready=false;error("GROUP_RENDER_RETRY_FAILED")}
     val row=DesktopRow("550000000000091",group.url+"posts/550000000000091/","DOM",null,"NONE",null,null,null,null,null,"NOT_PROPERTY",false,0)
     return SavedResult(System.currentTimeMillis(),listOf(row),emptyList(),emptyList(),captureStats=DesktopProtocol.emptyStats()+mapOf("pageVisible" to 1,"scrollMoves" to 1))
    }
   }
  }
  fun worker()=androidx.work.testing.TestListenableWorkerBuilder<WatcherAutomationWorker>(context).setWorkerFactory(factory).build()
  try {
   context.deleteDatabase("watcher-outbox-v1.db")
   prefs.edit().clear().putBoolean("enabled",true).putLong("schedule_since",0).putString("requested_scan",token).putString(ManualForegroundScan.KEY,token).commit()
   WatcherAutomation.uiVisible=true
   worker().doWork();assertEquals(0,calls);assertEquals("WAITING_FOR_SCAN_SCREEN",WatcherScanStatus.read(context).reason)
   val slot=WatcherCaptureReport.cycle("manual/$token")
   WatcherOutbox(context).use{assertFalse(it.scanned(slot,group.key));assertTrue(it.attemptedSources(slot).isEmpty())}
   assertEquals(token,prefs.getString("requested_scan",null))
   ready=true;interrupt=true;worker().doWork();assertEquals(1,calls)
   assertEquals("WAITING_FOR_SCAN_SCREEN",WatcherScanStatus.read(context).reason)
   WatcherOutbox(context).use{assertFalse("Hiding the screen must not close a source",it.scanned(slot,group.key))}
   assertEquals(token,prefs.getString("requested_scan",null))
   ready=true;interrupt=false;worker().doWork();assertEquals(2,calls)
   assertNull(prefs.getString("requested_scan",null))
   WatcherOutbox(context).use{assertTrue(it.scanned(slot,group.key))}
   context.deleteDatabase("watcher-outbox-v1.db");prefs.edit().remove("completed_slot").commit();WatcherAutomation.uiVisible=false;ready=false
   worker().doWork();assertEquals("The unchanged scheduled path ignores an old manual marker",3,calls)
   assertFalse(SourceRetryPolicy.closeFailure("WAITING_FOR_SCAN_SCREEN",true))
   context.deleteDatabase("watcher-outbox-v1.db");prefs.edit().remove("completed_slot").putString("requested_scan",token).putString(ManualForegroundScan.KEY,token).putString(ManualForegroundScan.WINDOW,"older-window").commit()
   worker().doWork();assertEquals("A later scheduled window must run while the manual screen is paused",4,calls)
   assertEquals("Calendar work must preserve the paused manual request",token,prefs.getString("requested_scan",null))
  }finally {
   WatcherAutomation.configure(context,false);restore(backup);WatcherAutomation.uiVisible=visible;WatcherGroups.setActive(oldGroups);catalog.edit().putString("watcher_active_groups",oldCatalog).commit();context.deleteDatabase("watcher-outbox-v1.db")
  }
 }
}
