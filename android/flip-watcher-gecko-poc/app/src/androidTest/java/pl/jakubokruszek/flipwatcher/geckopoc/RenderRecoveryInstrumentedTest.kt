package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.view.MotionEvent
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.geckoview.GeckoResult
import java.util.UUID

/** Suppress only frame evidence, not the actual DOM/identity/parser: models a
 * stalled or unsupported ImageReader without manufacturing rendered pixels. */
@RunWith(AndroidJUnit4::class)
class RenderRecoveryInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private fun server(pages:Map<String,String>,rewrite:(String)->String={it})=LoopbackFixtureServer(pages=pages){name->runCatching{context.assets.open(name).bufferedReader().use{rewrite(it.readText())}}.getOrNull()}

    @Test fun missingGroupFramesKeepBoundTextWithoutAnyPhotoCapture()=runBlocking {
        val path="/groups/$FIXTURE_GROUP_ID/";val server=server(mapOf(path to "desktop-viewport"))
        try{
            val saved=BackgroundWatcherScan(context).runFixture("http://127.0.0.1:${server.port}$path",suppressRenderEvidence=true){true}
            assertTrue(saved.rows.isNotEmpty());assertTrue(saved.postTexts.isNotEmpty())
            assertTrue(saved.photos.isEmpty());assertEquals(0,saved.captureStats["groupCaptureAttempts"])
            assertEquals(0,saved.captureStats["groupRenderedFrames"])
            assertEquals(1,saved.captureStats["groupSurfaceResets"])
            assertEquals(1,saved.captureStats["groupRenderTextFallback"])
            assertEquals("RENDER_TEXT_ONLY",WatcherCaptureReport.issue(saved))
        }finally{server.close()}
    }
    @Test fun missingProfileFramesKeepOwnStructuredAndCardTextWithoutPixels()=runBlocking {
        val source=WatcherGroup("61563667387467","Fixture","PROFILE");val server=server(mapOf("/profile.php" to "desktop-profile-modern"))
        try{
            val saved=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=${source.id}",suppressRenderEvidence=true){true}
            assertTrue(saved.rows.any{it.postId=="1655103482946823"&&it.price==368000.0})
            assertTrue(saved.rows.none{it.postId=="999999999999"})
            assertTrue(saved.postTexts.isNotEmpty());assertTrue(saved.photos.isEmpty())
            assertEquals(0,saved.captureStats["profileCaptureAttempts"])
            assertEquals(1,saved.captureStats["profileRenderTextFallback"])
            assertEquals("RENDER_TEXT_ONLY",WatcherCaptureReport.issue(saved))
        }finally{server.close()}
    }
    @Test fun textOnlyProfileStillRejectsConflictingOwner()=runBlocking {
        val source=WatcherGroup("61563667387467","Fixture","PROFILE")
        val server=server(mapOf("/profile.php" to "desktop-profile-offers")){it.replace("fb://profile/61563667387467","fb://profile/100008036582269")}
        try{
            val error=try{ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=${source.id}",suppressRenderEvidence=true){true};error("Expected rejection")}catch(e:ProfileReadFailure){e}
            assertEquals("PROFILE_IDENTITY_NOT_CONFIRMED",error.message)
        }finally{server.close()}
    }
    @Test fun nativePhotoGateRejectsRequestsEvenIfPageIgnoresTextOnlyFlag()=runBlocking {withContext(Dispatchers.Main){
        val view=object:WatcherViewport {
            override val width=1080;override val height=1920;override val isShown=true
            override fun hasWindowFocus()=true
            override fun onGenericMotionEvent(event:MotionEvent)=true
            override fun capturePixels():GeckoResult<android.graphics.Bitmap> = error("Text-only must not capture pixels")
        }
        val nonce=UUID.randomUUID().toString();val images=DesktopThumbnails(50)
        val bridge=DesktopViewportBridge(view,nonce,images,{true},background=true,capturesEnabled=false)
        fun request(action:String)=JSONObject().put("type","desktopViewportRequest").put("nonce",nonce).put("requestId",UUID.randomUUID().toString()).put("action",action)
        var probe:JSONObject?=null;bridge.handle(request("probe")){probe=it};assertTrue(checkNotNull(probe).getBoolean("accepted"))
        val tile=JSONObject().put("postId","550000000000091").put("slot",0).put("x",10).put("y",10).put("width",100).put("height",100)
        var ack:JSONObject?=null;bridge.handle(request("photos").put("width",1080).put("height",1920).put("tiles",JSONArray().put(tile))){ack=it}
        assertFalse(checkNotNull(ack).getBoolean("accepted"));assertEquals(0,bridge.captureCounts[0]);assertEquals(1,bridge.captureCounts[1]);bridge.close();images.clear()
    }}
    @Test fun richRenderEvidenceFitsTheServerContractWithoutLosingTimesOrQueueCounts(){
        val stats=(0 until 180).associate{"optionalCount$it" to 0}.toMutableMap()
        stats["groupRenderedFrames"]=0;stats["groupRenderTextFallback"]=1;stats["renderRuntimePaused"]=1
        val queue=mapOf("queuePending" to 2,"queueBlocked" to 12,"queueQualityHeld" to 1000,"queueSent" to 3400)
        val value=SavedResult(System.currentTimeMillis(),emptyList(),emptyList(),emptyList(),captureStats=stats)
        val report=WatcherCaptureReport.create(context,"capture-2/test",UUID.randomUUID().toString(),WatcherGroups.configured.first(),value,"RENDER_TEXT_ONLY",1000,queue)
        val measured=report.getJSONObject("stats")
        assertTrue(measured.length()<=160);assertEquals(1,measured.getInt("groupRenderTextFallback"));assertEquals(0,measured.getInt("groupRenderedFrames"))
        assertTrue(measured.has("capturedEpochDay"));assertTrue(measured.has("capturedDayMs"));assertEquals(3400,measured.getInt("queueSent"))
    }

}
