package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.os.Process
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.work.*
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.security.MessageDigest
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class RemoteBackgroundInstrumentedTest {
 private val context:Context=ApplicationProvider.getApplicationContext()
 private val prefs get()=WatcherAutomation.preferences(context)
 private fun restore(values:Map<String,*>) {val e=prefs.edit().clear();for((k,v)in values)when(v){is String->e.putString(k,v);is Boolean->e.putBoolean(k,v);is Long->e.putLong(k,v);is Int->e.putInt(k,v)};e.commit()}
 private fun enqueue(nonce:String,mode:String,extra:Data=Data.EMPTY):java.util.UUID {
  val input=Data.Builder().putAll(WatcherProcess.workData(context)).putAll(extra).putString("fixture_nonce",nonce).putString("fixture_mode",mode).build()
  val work=WatcherProcess.request(context).setInputData(input).build()
  WorkManager.getInstance(context).enqueue(work).result.get()
  return work.id
 }
 private suspend fun stage(n:Int)=withTimeout(90000){while(prefs.getInt("fixture_stage",0)<n)delay(100)}
 private suspend fun result(id:UUID):WorkInfo=withTimeout(240000){var info=WorkManager.getInstance(context).getWorkInfoById(id).get();while(info==null||!info.state.isFinished){delay(100);info=WorkManager.getInstance(context).getWorkInfoById(id).get()};checkNotNull(info)}
 @Test fun ownFramesAndPhotosContinueInSeparateProcessAfterMainActivityIsHiddenAndReopened()=runBlocking {
  val backup=prefs.all.toMap();val visible=WatcherAutomation.uiVisible;var oldSession:String?=null;var work:UUID?=null
  val catalog=context.getSharedPreferences("gecko_poc",Context.MODE_PRIVATE);val oldCatalog=catalog.getString("watcher_active_groups",null)
  val nonce=UUID.randomUUID().toString();val synthetic=System.currentTimeMillis().toString()
  val path="/groups/$FIXTURE_GROUP_ID/"
  val server=LoopbackFixtureServer(pages=mapOf(path to "desktop-green-sale-posters")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
  try {
   context.deleteDatabase("watcher-outbox-v1.db")
   prefs.edit().putBoolean("enabled",false).putString(RemoteScannerFixture.NONCE,nonce).putInt("fixture_go",0).putInt("fixture_stage",0).commit()
   WatcherAutomation.uiVisible=false
   ActivityScenario.launch(PocActivity::class.java).use { scenario->
    oldSession=WatcherSessionSync.read(context)
    val snapshots=JSONArray().put(JSONObject().put("name","c_user").put("value",synthetic).put("domain",".facebook.com").put("path","/").put("secure",true).put("httpOnly",true).put("hostOnly",false).put("session",true).put("sameSite","lax"))
     .put(JSONObject().put("name","xs").put("value","synthetic-"+nonce).put("domain",".facebook.com").put("path","/").put("secure",true).put("httpOnly",true).put("hostOnly",false).put("session",true).put("sameSite","lax"))
    WatcherSessionSync.write(context,snapshots.toString())
    val hash=MessageDigest.getInstance("SHA-256").digest(synthetic.toByteArray()).joinToString(""){"%02x".format(it)}
    work=enqueue(nonce,"render",Data.Builder().putString("fixture_url","http://127.0.0.1:${server.port}$path").putString("fixture_identity_hash",hash).build())
    stage(1)
    scenario.moveToState(Lifecycle.State.CREATED);withContext(Dispatchers.Main){};delay(1500)
    prefs.edit().putBoolean("enabled",true).putInt("fixture_go",1).commit();stage(2)
    WatcherAutomation.configure(context,false)
    assertTrue("Actual remote worker photos must be visible to the UI",WatcherScanStatus.read(context).photos>0)
    val cycle=checkNotNull(prefs.getString("capture_cycle",null))
    WatcherOutbox(context).use{assertTrue("Main must decrypt the remote worker evidence",it.cycleReports(cycle).isNotEmpty())}
    val refreshed=JSONArray(WatcherSessionSync.read(context))
    assertTrue("Updated session must return privately to the UI profile",(0 until refreshed.length()).map{refreshed.getJSONObject(it)}.any{it.optString("name")=="xs"&&it.optString("value")=="synthetic-renewed-"+nonce})
    scenario.moveToState(Lifecycle.State.RESUMED);delay(1000)
    snapshots.getJSONObject(0).put("value",synthetic+"1")
    WatcherSessionSync.write(context,snapshots.toString())
    scenario.moveToState(Lifecycle.State.CREATED);withContext(Dispatchers.Main){};delay(1500)
    prefs.edit().putBoolean("enabled",true).putInt("fixture_go",2).commit()
    val info=result(checkNotNull(work));assertEquals(WorkInfo.State.SUCCEEDED,info.state)
    val out=info.outputData
    assertNotEquals(Process.myPid(),out.getInt("pid",0));assertEquals(1,out.getInt("isolated",0));assertEquals(1,out.getInt("session",0))
    assertTrue(out.getInt("firstPhotos",0)>0);assertTrue(out.getInt("secondPhotos",0)>0)
    assertTrue(out.getInt("firstFrames",0)>0);assertTrue(out.getInt("secondFrames",0)>0);assertEquals(0,out.getInt("visible",-1))
    assertFalse("No screen-on grant is used",scenario.state.isAtLeast(Lifecycle.State.STARTED))
    val finalSession=JSONArray(WatcherSessionSync.read(context))
    assertTrue("A newer UI login must win over the older background session",(0 until finalSession.length()).map{finalSession.getJSONObject(it)}.any{it.optString("name")=="c_user"&&it.optString("value")==synthetic+"1"})
   }
  }finally {
   work?.let{WorkManager.getInstance(context).cancelWorkById(it).result.get()}
   oldSession?.let{WatcherSessionSync.write(context,it)}
   WatcherAutomation.configure(context,false);server.close();restore(backup);WatcherAutomation.uiVisible=visible;catalog.edit().putString("watcher_active_groups",oldCatalog).commit();context.deleteDatabase("watcher-outbox-v1.db")
  }
 }
 @Test fun mainStopWinsOverAnInFlightRemoteStatusWriteAndNewRequestsAreVisibleWithoutRestart()=runBlocking {
  val backup=prefs.all.toMap();val status=context.getSharedPreferences("watcher-scan-status-v1",Context.MODE_PRIVATE);val oldStatus=status.getString("state",null)
  val nonce=UUID.randomUUID().toString();val request=UUID.randomUUID().toString();val next=UUID.randomUUID().toString();var work:UUID?=null
  try {
   prefs.edit().putBoolean("enabled",true).putString(RemoteScannerFixture.NONCE,nonce).putString("requested_scan",request).putInt("fixture_go",0).putInt("fixture_stage",0).commit()
   work=enqueue(nonce,"control",Data.Builder().putString("fixture_next_request",next).build());stage(1)
   ScanUserControl.stop(context,{},{})
   val stoppedRun=WatcherScanStatus.read(context).run
   prefs.edit().putInt("fixture_go",1).commit();stage(2)
   assertEquals("STOPPED",WatcherScanStatus.read(context).phase);assertEquals(stoppedRun,WatcherScanStatus.read(context).run)
   assertNotEquals(999,WatcherScanStatus.read(context).posts)
   prefs.edit().putString("requested_scan",next).putInt("fixture_go",2).commit()
   val info=result(checkNotNull(work));assertEquals(WorkInfo.State.SUCCEEDED,info.state)
   assertEquals(1,info.outputData.getInt("stopped",0));assertEquals(1,info.outputData.getInt("fresh",0))
  }finally{work?.let{WorkManager.getInstance(context).cancelWorkById(it).result.get()};restore(backup);status.edit().putString("state",oldStatus).commit()}
 }
}
