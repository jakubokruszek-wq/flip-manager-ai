package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.geckoview.GeckoResult

@RunWith(AndroidJUnit4::class)
class NoticePreviewInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private suspend fun isolated(block:suspend ()->Unit){
        val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap()
        try{NoticePreview.clear(context);block()}
        finally{
            NoticePreview.clear(context)
            val edit=prefs.edit().clear();for((k,v)in backup)when(v){is String->edit.putString(k,v);is Boolean->edit.putBoolean(k,v);is Long->edit.putLong(k,v);is Int->edit.putInt(k,v)};edit.commit()
        }
    }
    @Test fun noImageIsCapturedWithoutTheSeparateUserRequest()=runBlocking {isolated {
        assertFalse(NoticePreview.capture(context,{true},{error("Must not capture without user request")}))
        assertEquals(0,NoticePreview.state(context));assertNull(NoticePreview.load(context))
    }}
    @Test fun failedOwnershipCheckDoesNotMaskTheOriginalReadFailure()=runBlocking {isolated {
        NoticePreview.request(context)
        assertFalse(NoticePreview.capture(context,{error("synthetic ownership failure")},{error("Must not capture an unverified page")}))
        assertNull(NoticePreview.load(context));assertEquals(1,NoticePreview.state(context))
    }}
    @Test fun changedPageCannotSupplyThePreviewAndItsBitmapIsRecycled()=runBlocking {isolated {
        NoticePreview.request(context);var reads=0
        val bitmap=Bitmap.createBitmap(32,32,Bitmap.Config.ARGB_8888)
        assertFalse(NoticePreview.capture(context,{++reads==1},{GeckoResult.fromValue(bitmap)}))
        assertTrue(bitmap.isRecycled);assertEquals(1,NoticePreview.state(context));assertNull(NoticePreview.load(context))
    }}
    @Test fun latePixelResultAfterTimeoutIsRecycledWithoutBeingSaved()=runBlocking {isolated {
        NoticePreview.request(context)
        val result=GeckoResult<Bitmap>(Handler(Looper.getMainLooper()));val bitmap=Bitmap.createBitmap(32,32,Bitmap.Config.ARGB_8888)
        Handler(Looper.getMainLooper()).postDelayed({result.complete(bitmap)},300)
        assertFalse(NoticePreview.capture(context,{true},{result},timeoutMs=25))
        withTimeout(2000){while(!bitmap.isRecycled)delay(20)};assertNull(NoticePreview.load(context))
    }}
    @Test fun realOwnBlockingWindowIsSavedOnlyLocallyAndExpires()=runBlocking {isolated {
        val path="/groups/$FIXTURE_GROUP_ID/"
        val server=LoopbackFixtureServer(pages=mapOf(path to "desktop-green-sale-posters")){name->
            runCatching{context.assets.open(name).bufferedReader().use{it.readText()}.let{html->
                if(!name.endsWith(".html"))html else html.replace("</body>","<div role=\"dialog\" aria-modal=\"true\" aria-label=\"Unknown\" style=\"position:fixed;inset:0;z-index:99999;background:white\"><h2>Komunikat testowy</h2><button type=\"button\">Continue</button></div></body>")
            }}.getOrNull()
        }
        try {
            NoticePreview.request(context)
            val error=runCatching{withTimeout(120000){BackgroundWatcherScan(context).runFixture("http://127.0.0.1:${server.port}$path"){true}}}.exceptionOrNull()
            assertTrue(error is GroupReadFailure);val failure=error as GroupReadFailure
            assertEquals("SCAN_NOTICE_BLOCKED",failure.message);assertEquals(1,failure.stats["noticePreviewCaptured"])
            assertEquals(2,NoticePreview.state(context));val image=checkNotNull(NoticePreview.load(context))
            try{assertEquals(1080,image.width);assertEquals(1920,image.height);assertTrue(Color.red(image.getPixel(image.width/2,image.height/2))>240)}finally{image.recycle()}
            assertEquals(0,NoticePreview.state(context,System.currentTimeMillis()+11*60_000L));assertNull(NoticePreview.load(context))
        }finally{server.close()}
    }}
    @Test fun savedImageOpensInTheMonitorWithoutAcquiringABrowser()=runBlocking {isolated {
        NoticePreview.request(context)
        val bitmap=Bitmap.createBitmap(32,32,Bitmap.Config.ARGB_8888).apply{eraseColor(Color.BLUE)}
        assertTrue(NoticePreview.capture(context,{true},{GeckoResult.fromValue(bitmap)}))
        val commands=WatcherSessionSync.mainLiveCommands
        val automation=androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation
        ActivityScenario.launch(ScanStatusActivity::class.java).use{scenario->
            scenario.onActivity{activity->
                activity.window.decorView.findViewWithTag<android.widget.Button>("scan.journal.toggle").performClick()
                activity.window.decorView.findViewWithTag<android.widget.Button>("scan.notice.preview").performClick()
            }
            withTimeout(5000){while(automation.rootInActiveWindow?.findAccessibilityNodeInfosByText("Okno blokujące skaner").orEmpty().isEmpty())delay(50)}
            assertEquals(commands,WatcherSessionSync.mainLiveCommands)
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
        }
    }}
    @Test fun monitorRequestDoesNotStartAScanOrAcquireABrowser()=runBlocking {isolated {
        val prefs=WatcherAutomation.preferences(context);val requested=prefs.getString("requested_scan",null)
        val enabled=WatcherAutomation.enabled(context);val commands=WatcherSessionSync.mainLiveCommands
        ActivityScenario.launch(ScanStatusActivity::class.java).use{scenario->
            scenario.onActivity{activity->
                activity.window.decorView.findViewWithTag<android.widget.Button>("scan.journal.toggle").performClick()
                activity.window.decorView.findViewWithTag<android.widget.Button>("scan.notice.preview").performClick()
            }
            withTimeout(5000){while(NoticePreview.state(context)!=1)delay(50)}
            assertEquals(requested,prefs.getString("requested_scan",null));assertEquals(enabled,WatcherAutomation.enabled(context))
            assertEquals(commands,WatcherSessionSync.mainLiveCommands)
        }
    }}
}
