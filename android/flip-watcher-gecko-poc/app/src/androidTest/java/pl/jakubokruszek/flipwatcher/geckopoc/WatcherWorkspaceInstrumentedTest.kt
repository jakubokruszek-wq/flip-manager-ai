package pl.jakubokruszek.flipwatcher.geckopoc

import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WatcherWorkspaceInstrumentedTest {
    private fun root(a:PocActivity)=a.findViewById<ViewGroup>(android.R.id.content)
    private fun screenshot(a:PocActivity,name:String){
        val v=a.window.decorView
        val bitmap=android.graphics.Bitmap.createBitmap(v.width,v.height,android.graphics.Bitmap.Config.ARGB_8888)
        v.draw(android.graphics.Canvas(bitmap))
        java.io.File(a.getExternalFilesDir(null),"ui-$name.png").outputStream().use{bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}
        bitmap.recycle()
    }
    @Test fun facebookTabWorksWhileHistoryIsLocked(){
        assertTrue(WatcherAutomation.lock.tryLock())
        try{
            ActivityScenario.launch(PocActivity::class.java).use{scenario->
                scenario.onActivity{a->
                    val login=root(a).findViewWithTag<Button>("workspace.facebook.login")
                    assertTrue(login.isEnabled&&login.isShown)
                    val tab=root(a).findViewWithTag<Button>("poc.tab.facebook")
                    assertTrue(tab.isEnabled)
                    tab.performClick()
                    assertTrue(root(a).findViewWithTag<View>("poc.browser").isShown)
                    assertTrue(root(a).findViewWithTag<Button>("poc.tool.signIn").isShown)
                }
            }
        }finally{WatcherAutomation.lock.unlock()}
    }
    @Test fun homeIsDefaultAndSettingsKeepAdvancedToolsCollapsed(){
        ActivityScenario.launch(PocActivity::class.java).use{scenario->
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.onActivity{a->
                assertTrue(root(a).findViewWithTag<View>("workspace.home").isShown)
                assertFalse(root(a).findViewWithTag<View>("poc.browser").isShown)
                screenshot(a,"home")
                root(a).findViewWithTag<Button>("poc.tool.tools").performClick()
                val menu=a.diagnosticsDialog!!.window!!.decorView
                assertFalse(menu.findViewWithTag<View>("workspace.advanced.content").isShown)
                assertFalse(menu.findViewWithTag<View>("poc.tool.deleteResults").isShown)
                menu.findViewWithTag<Button>("workspace.advanced").performClick()
                assertTrue(menu.findViewWithTag<View>("workspace.advanced.content").isShown)
                assertFalse(menu.findViewWithTag<View>("workspace.archive.content").isShown)
                menu.findViewWithTag<Button>("workspace.archive").performClick()
                assertTrue(menu.findViewWithTag<View>("workspace.archive.content").isShown)
            }
        }
    }
    @Test fun offerWithoutPriceRemainsVisibleAndOldToolsRequireExpansion(){
        ActivityScenario.launch(PocActivity::class.java).use{scenario->scenario.onActivity{a->
            root(a).findViewWithTag<Button>("poc.tab.offers").performClick()
            val p=root(a).findViewWithTag<OffersPanel>("poc.offers")
            val id="1655103482946827"
            val row=DesktopRow(id,"https://www.facebook.com/groups/$FIXTURE_GROUP_ID/posts/$id/","DOM",null,"NONE",42.0,2,"Widzew",null,"Testowa","SELL_PROPERTY",true,0,"CANDIDATE")
            p.showRows(listOf(row),postTexts=mapOf(id to "Sprzedam mieszkanie 42 m2 w Łodzi, cena do uzgodnienia."))
            assertNotNull(p.findViewWithTag<View>("poc.offer.card.$id"))
            assertEquals("Cena niepodana",p.findViewWithTag<TextView>("poc.offer.price.$id").text.toString())
            assertFalse(p.findViewWithTag<View>("poc.offers.tools.content").isShown)
            assertFalse(p.findViewWithTag<View>("poc.offer.details.$id.content").isShown)
            p.findViewWithTag<Button>("poc.offers.tools").performClick()
            assertTrue(p.findViewWithTag<View>("poc.offers.tools.content").isShown)
            p.findViewWithTag<Button>("poc.offers.tools").performClick()
        }}
    }
    @Test fun scheduleRemainsAccessibleWithTechnicalDataHidden(){
        ActivityScenario.launch(PocActivity::class.java).use{scenario->
            scenario.onActivity{a->a.showAutomationSettings("Fixture journal\n".repeat(200))}
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.onActivity{a->
                val v=a.automationStatusDialog!!.window!!.decorView
                assertTrue(v.findViewWithTag<View>("automation.edit").isShown)
                assertFalse(v.findViewWithTag<View>("automation.render.diagnostics").isShown)
                assertFalse(v.findViewWithTag<View>("automation.status").isShown)
                v.findViewWithTag<Button>("automation.advanced").performClick()
                assertTrue(v.findViewWithTag<View>("automation.status").isShown)
            }
        }
    }
}
