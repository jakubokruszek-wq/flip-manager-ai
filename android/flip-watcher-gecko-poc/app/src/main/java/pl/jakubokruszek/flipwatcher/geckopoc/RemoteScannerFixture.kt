package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.os.Process
import android.os.SystemClock
import androidx.work.Data
import androidx.work.ListenableWorker
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import java.security.MessageDigest

/** Native-test-only seam: private nonce, loopback-only documents, synthetic session,
 * and integer output. Never accepts a Facebook URL or business/network credentials. */
internal object RemoteScannerFixture {
 const val NONCE="instrumentation_remote_fixture"
 suspend fun run(context:Context,input:Data):ListenableWorker.Result? {
  val nonce=input.getString("fixture_nonce")?:return null
  val prefs=WatcherAutomation.preferences(context)
  check(java.util.UUID.fromString(nonce).toString()==nonce&&prefs.getString(NONCE,null)==nonce){"FIXTURE_DENIED"}
  check(WatcherProcess.scanner){"FIXTURE_PROCESS"}
  val mode=input.getString("fixture_mode")
  val output=Data.Builder().putInt("pid",Process.myPid())
  suspend fun waitFor(number:Int)=withTimeout(90000){while(prefs.getInt("fixture_go",0)<number){check(prefs.getString(NONCE,null)==nonce);delay(50)}}
  if(mode=="render") {
   val target=checkNotNull(input.getString("fixture_url"));val uri=java.net.URI(target)
   require(uri.scheme=="http"&&uri.host=="127.0.0.1"&&uri.path=="/groups/$FIXTURE_GROUP_ID/"&&uri.rawQuery==null&&uri.rawFragment==null)
   fun user(raw:String):String? {val a=JSONArray(raw);return (0 until a.length()).map{a.getJSONObject(it)}.firstOrNull{it.optString("name")=="c_user"}?.optString("value")}
   fun digest(value:String?)=value?.let{MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).joinToString(""){b->"%02x".format(b)}}
   val isolated=digest(user(WatcherSessionSync.read(context)))!=input.getString("fixture_identity_hash")
   check(isolated){"FIXTURE_PROFILES_SHARED"}
   val session=WatcherSessionSync(context);session.start()
   check(digest(user(WatcherSessionSync.read(context)))==input.getString("fixture_identity_hash")){"FIXTURE_SESSION_TRANSFER"}
   prefs.edit().putInt("fixture_stage",1).commit();waitFor(1)
   val first=BackgroundWatcherScan(context).runFixture(target,alive={prefs.getString(NONCE,null)==nonce})
   check(first.rows.isNotEmpty()&&first.photos.isNotEmpty()){"FIXTURE_CAPTURE_FIRST"}
   val renewed=JSONArray(WatcherSessionSync.read(context))
   for(i in 0 until renewed.length())if(renewed.getJSONObject(i).optString("name")=="xs")renewed.getJSONObject(i).put("value","synthetic-renewed-"+nonce)
   WatcherSessionSync.write(context,renewed.toString());session.flush()
   prefs.edit().putInt("fixture_stage",2).commit();waitFor(2)
   val second=BackgroundWatcherScan(context).runFixture(target,alive={prefs.getString(NONCE,null)==nonce})
   check(second.rows.isNotEmpty()&&second.photos.isNotEmpty()){"FIXTURE_CAPTURE_SECOND"}
   session.flush()
   return ListenableWorker.Result.success(output.putInt("isolated",1).putInt("session",1)
    .putInt("firstPhotos",first.photos.size).putInt("secondPhotos",second.photos.size)
    .putInt("firstFrames",first.captureStats["groupRenderedFrames"]?:0).putInt("secondFrames",second.captureStats["groupRenderedFrames"]?:0)
    .putInt("visible",if(RenderComparisonVisibility.hasStartedActivity)1 else 0).build())
  }
  require(mode=="control")
  val request=checkNotNull(prefs.getString("requested_scan",null));val slot=WatcherCaptureReport.cycle("manual/$request")
  WatcherScanStatus.begin(context,nonce)
  // Hold a remote read-modify-write open while Main retires this run via Stop.
  WatcherScanStatus.update(context,nonce){state->
   prefs.edit().putInt("fixture_stage",1).commit()
   val until=SystemClock.elapsedRealtime()+15000
   while(prefs.getInt("fixture_go",0)<1&&SystemClock.elapsedRealtime()<until)Thread.sleep(25)
   check(prefs.getInt("fixture_go",0)>=1){"FIXTURE_CONTROL_TIMEOUT"}
   state.copy(phase="READING",posts=999)
  }
  val stopped=ScanUserControl.isStopped(context,slot)
  WatcherScanStatus.finish(context,nonce,"DONE")
  prefs.edit().putInt("fixture_stage",2).commit();waitFor(2)
  check(prefs.getString("requested_scan",null)==input.getString("fixture_next_request")){"FIXTURE_STALE_PREFERENCES"}
  return ListenableWorker.Result.success(output.putInt("stopped",if(stopped)1 else 0).putInt("fresh",1).build())
 }
}
