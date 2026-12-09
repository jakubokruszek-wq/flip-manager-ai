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
class BackgroundNoticeInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private fun server(hydrate:Boolean)=LoopbackFixtureServer(pages=mapOf("/groups/$FIXTURE_GROUP_ID/" to "desktop-green-sale-posters")){name->
        runCatching{context.assets.open(name).bufferedReader().use{it.readText()}.let{html->
            if(!name.endsWith(".html"))html else html.replace("</body>","""
            <div id="notice" role="dialog" aria-modal="true" aria-label="Unknown" style="position:fixed;inset:0;z-index:99999;background:white"><button type="button">Close</button></div>
            <script>
            const notice=document.querySelector('#notice');notice.querySelector('button').onclick=()=>notice.remove();
            if(${hydrate}){const rect=notice.getBoundingClientRect.bind(notice);let armed=false;notice.getBoundingClientRect=()=>{if(!armed){armed=true;setTimeout(()=>notice.setAttribute('aria-label','Push notifications request'),250)}return rect()};}
            </script></body>
            """.trimIndent())
        }}.getOrNull()
    }
    @Test fun realBackgroundReaderWaitsForKnownHydratingNoticeAndRetainsOffers()=runBlocking {
        val server=server(true)
        try {
            val result=withTimeout(120000){BackgroundWatcherScan(context).runFixture("http://127.0.0.1:${server.port}/groups/$FIXTURE_GROUP_ID/"){true}}
            assertEquals(1,result.captureStats["noticeDetected"]);assertEquals(1,result.captureStats["noticeClosed"])
            assertTrue("Actual own post evidence must survive notification dismissal",result.rows.isNotEmpty())
            assertTrue((result.captureStats["groupRenderedFrames"]?:0)>0)
        }finally{server.close()}
    }
    @Test fun realUnknownModalProducesBoundedFailureReportWithoutPretendingNoOffers()=runBlocking {
        val server=server(false)
        try {
            val error=runCatching{withTimeout(120000){BackgroundWatcherScan(context).runFixture("http://127.0.0.1:${server.port}/groups/$FIXTURE_GROUP_ID/"){true}}}.exceptionOrNull()
            assertTrue("Unknown modal must remain a failed read",error is GroupReadFailure)
            val failure=error as GroupReadFailure
            assertEquals("SCAN_NOTICE_BLOCKED",failure.message);assertEquals(1,failure.stats["noticeReason"])
            assertEquals(1,failure.stats["noticeVisible"]);assertTrue((failure.stats["groupRenderedFrames"]?:0)>0)
            val report=WatcherCaptureReport.create(context,"fixture","fixture",WatcherGroup(FIXTURE_GROUP_ID,"Fixture"),null,checkNotNull(failure.message),failureStats=failure.stats)
            assertEquals(1,report.getJSONObject("stats").getInt("noticeReason"));assertEquals(0,report.getJSONArray("posts").length())
        }finally{server.close()}
    }
}
