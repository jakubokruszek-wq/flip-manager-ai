package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class BackgroundMissingPhotoInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private val group="1234567890123";private val id="1655103482946827"
    private fun row()=DesktopRow(id,"https://www.facebook.com/groups/$group/posts/$id/","DOM",319000.0,"EXPLICIT_TOTAL",42.0,2,null,null,null,"SELL_PROPERTY",true,0,"CANDIDATE")
    private fun server(transform:(String)->String={it})=LoopbackFixtureServer(pages=mapOf("/groups/$group/posts/$id/" to "background-detail-photo")){name->runCatching{transform(context.assets.open(name).bufferedReader().use{it.readText()})}.getOrNull()}
    @Test fun exactOwnDetailScrollsOffscreenImageIntoViewAndCopiesOnlyOwnedPixels()=runBlocking {
        val server=server();val images=DesktopThumbnails(50)
        try {
            val original=row()
            val saved=withTimeout(30000){BackgroundMissingPhotoScan(context).captureFixture(group,original,"http://127.0.0.1:${server.port}/groups/$group/posts/$id/",images){true}}
            assertTrue("Own detail photo must be committed",saved);assertEquals(1,images.rows(id).size)
            assertTrue(images.rows(id)[0].width<=192);assertTrue(images.rows(id)[0].height<=144)
            val encoded=BackgroundPhotoEncoding.encode(listOf(original),images)
            assertEquals(1,encoded.size);assertEquals(id,encoded[0].postId);assertTrue(encoded[0].jpeg.isNotEmpty())
            assertEquals(0,original.photos);assertEquals(319000.0,original.price)
        }finally{images.clear();server.close()}
    }
    @Test fun foreignRootCannotSupplyPhotoEvenOnExactRequestedPermalink()=runBlocking {
        val server=server{it.replace("/posts/$id/","/posts/9999999999999/")};val images=DesktopThumbnails(50)
        try {
            val captured=withTimeout(30000){BackgroundMissingPhotoScan(context).captureFixture(group,row(),"http://127.0.0.1:${server.port}/groups/$group/posts/$id/",images){true}}
            assertFalse(captured);assertEquals(0,images.count)
        }finally{images.clear();server.close()}
    }
    @Test fun trueTextOnlyPostKeepsItsFactsWithoutInventingAPhoto()=runBlocking {
        val server=server{it.replace(Regex("<img[^>]+>"),"")};val images=DesktopThumbnails(50)
        try {
            val original=row()
            assertFalse(withTimeout(30000){BackgroundMissingPhotoScan(context).captureFixture(group,original,"http://127.0.0.1:${server.port}/groups/$group/posts/$id/",images){true}})
            assertEquals(0,images.count);assertEquals("SELL_PROPERTY",original.intent);assertEquals(42.0,original.area)
        }finally{images.clear();server.close()}
    }
    @Test fun productionQueueRecoversDelayedPhotoOnlyFeedUnitAndReportFitsBackendLimit()=runBlocking {
        val server=server { body->
            body.replace("<article role=\"article\">","<div data-pagelet=\"FeedUnit_0\">")
                .replace("</article>","</div>")
                .replace(Regex("<div data-ad-preview=\"message\">.*?</div>"),"")
                .replace("</body>","<script>const own=document.querySelector('[data-pagelet]');own.remove();setTimeout(()=>document.querySelector('main').append(own),1500);</script></body>")
        }
        val images=DesktopThumbnails(50)
        try {
            val stats=withTimeout(30000){BackgroundMissingPhotoScan(context).runFixture(group,listOf(row()),images,
                android.os.SystemClock.elapsedRealtime()+175000,{true},"http://127.0.0.1:${server.port}")}
            assertEquals(1,stats["photoDetailAttempts"]);assertEquals(1,stats["photoDetailCompleted"])
            assertEquals(PhotoDetailReason.CAPTURED,stats["photoDetailReason1"])
            assertTrue((stats["photoDetailReadAttempts"]?:0)>=1);assertEquals(1,images.rows(id).size)
            val renderer=listOf("groupCaptureAttempts","groupCaptureInactive","groupCaptureAspect","groupCaptureFrame","groupCaptureLate","groupCaptureError","groupCapturePending","groupCaptureCommitted","groupRenderedFrames","groupSurfaceResets").associateWith{0}
            val fullStats=DesktopProtocol.statKeys.associateWith{0}+renderer+stats
            val value=SavedResult(System.currentTimeMillis(),listOf(row()),emptyList(),BackgroundPhotoEncoding.encode(listOf(row()),images),captureStats=fullStats)
            val queue=mapOf("queuePending" to 0,"queueBlocked" to 0,"queueQualityHeld" to 0,"queueSent" to 0)
            val report=WatcherCaptureReport.create(context,"fixture","fixture",WatcherGroup(group,"Fixture"),value,"",1000,queue)
            assertEquals(160,report.getJSONObject("stats").length())
            assertTrue(report.getJSONObject("stats").has("capturedEpochDay"));assertTrue(report.getJSONObject("stats").has("queueSent"))
            assertEquals(1,report.getJSONArray("posts").getJSONObject(0).getInt("photos"))
        }finally{images.clear();server.close()}
    }
    @Test fun productionQueueDistinguishesForeignRootAndTrueTextOnlyFromTransportFailure()=runBlocking {
        for(foreign in listOf(true,false)){
            val server=server{body->if(foreign)body.replace("/posts/$id/","/posts/9999999999999/")else body.replace(Regex("<img[^>]+>"),"")}
            val images=DesktopThumbnails(50)
            try {
                val stats=withTimeout(30000){BackgroundMissingPhotoScan(context).runFixture(group,listOf(row()),images,
                    android.os.SystemClock.elapsedRealtime()+175000,{true},"http://127.0.0.1:${server.port}")}
                assertEquals(1,stats["photoDetailAttempts"]);assertEquals(0,stats["photoDetailCompleted"]);assertEquals(0,stats["photoDetailFailed"])
                assertEquals(if(foreign)PhotoDetailReason.OWN_POST_MISSING else PhotoDetailReason.NO_IMAGE,stats["photoDetailReason1"])
                assertEquals(0,images.count);assertEquals(1,stats["photoDetailUnresolved"])
            }finally{images.clear();server.close()}
        }
    }
    @Test fun productionQueueReportsRejectedNavigationWithoutInventingAnEmptyPost()=runBlocking {
        val server=LoopbackFixtureServer(redirects=mapOf("/groups/$group/posts/$id/" to "/groups/$group/posts/9999999999999/")){null}
        val images=DesktopThumbnails(50)
        try {
            val stats=withTimeout(30000){BackgroundMissingPhotoScan(context).runFixture(group,listOf(row()),images,
                android.os.SystemClock.elapsedRealtime()+175000,{true},"http://127.0.0.1:${server.port}")}
            assertEquals(PhotoDetailReason.NAVIGATION,stats["photoDetailReason1"]);assertEquals(0,images.count)
            assertEquals(0,stats["photoDetailCompleted"]);assertEquals(1,stats["photoDetailUnresolved"])
        }finally{images.clear();server.close()}
    }

    @Test fun ownPhotoIsCapturedWhenParserBecomesInteractiveAfterOldEightSecondWindow()=runBlocking {
        val path="/groups/$group/posts/$id/"
        val server=LoopbackFixtureServer(pages=mapOf(path to "background-detail-photo","/slow.js" to "load-script"),onRequest={url,_->if(url=="/slow.js")Thread.sleep(9500)}){name->
            if(name.endsWith("load-script.html"))"/* delayed parser resource */"
            else runCatching{context.assets.open(name).bufferedReader().use{it.readText()}.replace("</body>","<script src='/slow.js'></script></body>")}.getOrNull()
        }
        val images=DesktopThumbnails(50)
        try {
            val stats=withTimeout(45000){BackgroundMissingPhotoScan(context).runFixture(group,listOf(row()),images,
                android.os.SystemClock.elapsedRealtime()+175000,{true},"http://127.0.0.1:${server.port}")}
            assertEquals(1,stats["photoDetailCompleted"])
            assertEquals(PhotoDetailReason.CAPTURED,stats["photoDetailReason1"])
            assertTrue("Reader must survive the former8s readiness cutoff: $stats",(stats["photoDetailReadyMs"]?:0)>=8000)
            assertEquals(1,images.rows(id).size)
            assertEquals(17,stats.size)
        }finally{images.clear();server.close()}
    }

}
