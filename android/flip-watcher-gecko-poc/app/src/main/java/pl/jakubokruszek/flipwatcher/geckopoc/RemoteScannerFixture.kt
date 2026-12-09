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
 suspend fun run(context:Context,input:Data,parameters:androidx.work.WorkerParameters):ListenableWorker.Result? {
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
   val restored=JSONArray(WatcherSessionSync.read(context))
   fun restoredCookie(name:String)=(0 until restored.length()).map{restored.getJSONObject(it)}.firstOrNull{it.optString("name")==name}
   check(restoredCookie("fixture_checkpoint")?.let{it.optString("path")=="/login/checkpoint/"&&it.optBoolean("httpOnly")&&it.optString("value")=="synthetic-"+nonce}==true){"FIXTURE_SUBPATH_TRANSFER"}
   check(restoredCookie("fixture_host_path")?.let{it.optString("path")=="/login/"&&it.optBoolean("hostOnly")&&it.optString("sameSite")=="strict"}==true){"FIXTURE_HOST_PATH_TRANSFER"}
   check(restoredCookie("__Host-fixture")?.let{it.optBoolean("hostOnly")&&it.optBoolean("secure")&&it.optString("sameSite")=="no_restriction"}==true){"FIXTURE_PREFIX_TRANSFER"}
   val legacySite=input.getString("fixture_legacy_site")
   require(legacySite in setOf("unspecified","no_restriction","lax","strict"))
   check(restoredCookie("fixture_legacy")?.let{!it.optBoolean("secure")&&it.optString("sameSite")==legacySite}==true){"FIXTURE_UNSPECIFIED_TRANSFER"}
   check(restoredCookie("fixture_expired")==null){"FIXTURE_EXPIRED_TRANSFER"}
   suspend fun capture():SavedResult {
    val request=java.util.UUID.randomUUID().toString()
    prefs.edit().putString("requested_scan",request).putString(ManualScanHandoff.KEY,request).remove("completed_slot").commit()
    val credentials=WatcherLink.Credentials("12345678-1234-1234-1234-123456789012","fixture-unused-credential")
    var captured:SavedResult?=null
    val core=object:WatcherAutomationWorker(context,parameters){
     override fun credentials(context:Context)=credentials
     override fun groups(credentials:WatcherLink.Credentials)=listOf(WatcherGroup(FIXTURE_GROUP_ID,"fixture"))
     override fun send(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item)="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
     override fun sendReport(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item){}
     override suspend fun prepareBrowser(){session.ensure()}
     override fun continueScan(context:Context){}
     override fun scheduleFuture(context:Context){}
     override suspend fun scan(group:WatcherGroup,progress:(String)->Unit):SavedResult {
      return BackgroundWatcherScan(context).runFixture(target,alive={prefs.getString(NONCE,null)==nonce&&!WatcherAutomation.uiVisible&&!ScanUserControl.isStopped(context,WatcherCaptureReport.cycle("manual/$request"))}).also{captured=it}
     }
    }
    core.doWork()
    check(WatcherScanStatus.read(context).photos>0){"FIXTURE_CORE_NOT_SAVED"}
    return checkNotNull(captured){"FIXTURE_CORE_NOT_SCANNED"}
   }
   check(digest(user(WatcherSessionSync.read(context)))==input.getString("fixture_identity_hash")){"FIXTURE_SESSION_TRANSFER"}
   prefs.edit().putInt("fixture_stage",1).commit();waitFor(1)
   val first=capture()
   check(first.rows.isNotEmpty()&&first.photos.isNotEmpty()){"FIXTURE_CAPTURE_FIRST"}
   val renewed=JSONArray(WatcherSessionSync.read(context))
   for(i in 0 until renewed.length())if(renewed.getJSONObject(i).optString("name")=="xs")renewed.getJSONObject(i).put("value","synthetic-renewed-"+nonce)
   WatcherSessionSync.write(context,renewed.toString());session.flush()
   prefs.edit().putInt("fixture_stage",2).commit();waitFor(2)
   val second=capture()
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
