package pl.jakubokruszek.flipwatcher.geckopoc
import android.content.Context
import android.widget.Button
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Test
import org.junit.Assert.*
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WatcherScheduleInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    @Test fun interruptionRecoveryIsUniqueDelayedNetworkConstrainedAndRespectsDisable() {
        val prefs=WatcherAutomation.preferences(context)
        val old=WatcherAutomation.enabled(context);val at=prefs.getLong("continuation_at",0)
        var calls=0
        try {
            prefs.edit().putBoolean("enabled",true).commit()
            val before=System.currentTimeMillis()
            WatcherAutomation.recoverInterrupted(context){name,policy,request->
                calls++
                assertEquals(WatcherAutomation.RECOVERY_WORK,name)
                assertEquals(androidx.work.ExistingWorkPolicy.KEEP,policy)
                assertTrue(request.tags.contains(WatcherAutomation.CONTINUATION_TAG))
                assertEquals(androidx.work.NetworkType.CONNECTED,request.workSpec.constraints.requiredNetworkType)
                assertEquals(30_000L,request.workSpec.initialDelay)
            }
            assertEquals(1,calls)
            assertTrue(prefs.getLong("continuation_at",0)>=before+30_000L)
            prefs.edit().putBoolean("enabled",false).commit()
            WatcherAutomation.recoverInterrupted(context){_,_,_->calls++}
            assertEquals("Disabled automation must never restart itself",1,calls)
        }finally{prefs.edit().putBoolean("enabled",old).putLong("continuation_at",at).commit()}
    }
    @Test fun actualTimePickerSavesAndRecreationKeepsMinutes() {
        val prefs=WatcherAutomation.preferences(context)
        val old=prefs.getString("scan_minutes",null);val since=prefs.getLong("schedule_since",0)
        assertFalse("Fixture must not enable live automation",WatcherAutomation.enabled(context))
        try {
            WatcherAutomation.saveSchedule(context,listOf(420,900,1380))
            ActivityScenario.launch(PocActivity::class.java).use { scenario ->
                scenario.onActivity { activity ->
                    activity.editAutomationSchedule()
                    activity.automationScheduleDialog!!.findViewById<android.view.View>(android.R.id.content)
                        .findViewWithTag<Button>("automation.time.0").performClick()
                    val picker=activity.automationTimeDialog!!
                    picker.updateTime(6,25)
                    picker.getButton(android.app.AlertDialog.BUTTON_POSITIVE).performClick()
                    activity.automationScheduleDialog!!.getButton(android.app.AlertDialog.BUTTON_POSITIVE).performClick()
                    assertEquals(listOf(385,900,1380),WatcherAutomation.schedule(context))
                }
                scenario.recreate()
                scenario.onActivity { activity ->
                    activity.editAutomationSchedule()
                    val button=activity.automationScheduleDialog!!.findViewById<android.view.View>(android.R.id.content)
                        .findViewWithTag<Button>("automation.time.0")
                    assertEquals("06:25",button.text.toString())
                    activity.automationScheduleDialog!!.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).performClick()
                }
            }
            assertTrue(runCatching{WatcherAutomation.saveSchedule(context,listOf(385,385,1380))}.isFailure)
            assertEquals(listOf(385,900,1380),WatcherAutomation.schedule(context))
        } finally {
            prefs.edit().putString("scan_minutes",old).putLong("schedule_since",since).commit()
        }
    }
    @Test fun longJournalCannotHideScheduleButtonOnCompactDialog() {
        ActivityScenario.launch(PocActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.showAutomationSettings((1..200).joinToString("\n"){"SCAN_STARTED ($it)"})
                val dp=activity.resources.displayMetrics.density
                activity.automationStatusDialog!!.window!!.setLayout((320*dp).toInt(),(480*dp).toInt())
            }
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.onActivity { activity ->
                val dialog=activity.automationStatusDialog!!
                val decor=dialog.window!!.decorView
                val button=decor.findViewWithTag<Button>("automation.edit")
                val visible=android.graphics.Rect()
                assertTrue("Edit hours must be visible before scrolling the journal",button.getGlobalVisibleRect(visible))
                assertEquals("The whole edit control must fit",button.height,visible.height())
                val scroll=decor.findViewWithTag<android.widget.ScrollView>("automation.scroll")
                assertFalse("Technical journal is collapsed by default",decor.findViewWithTag<android.view.View>("automation.status").isShown)
                button.performClick()
            }
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.onActivity { activity ->
                assertNull(activity.automationStatusDialog)
                assertTrue(activity.automationScheduleDialog!!.isShowing)
            }
        }
    }
    @Test fun actualCountPickerSavesOneFourAndTwelveSlotsAndRecreationKeepsCount(){
        val prefs=WatcherAutomation.preferences(context);val old=prefs.getString("scan_minutes",null);val since=prefs.getLong("schedule_since",0)
        assertFalse(WatcherAutomation.enabled(context))
        try {
            WatcherAutomation.saveSchedule(context,AutomationPolicy.defaultMinutes)
            ActivityScenario.launch(PocActivity::class.java).use { scenario ->
                for(count in listOf(1,4,12)){
                    scenario.onActivity { activity ->
                        activity.editAutomationSchedule()
                        val dialog=checkNotNull(activity.automationScheduleDialog)
                        val picker=dialog.window!!.decorView.findViewWithTag<android.widget.NumberPicker>("automation.count")
                        val input=(0 until picker.childCount).map{picker.getChildAt(it)}.filterIsInstance<android.widget.EditText>().single()
                        input.requestFocus();input.setText(count.toString());input.clearFocus()
                        assertEquals(count,picker.value)
                        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).performClick()
                        assertEquals(count,WatcherAutomation.schedule(context).size)
                    }
                    scenario.recreate()
                    scenario.onActivity { activity ->
                        activity.editAutomationSchedule()
                        val dialog=checkNotNull(activity.automationScheduleDialog)
                        val picker=dialog.window!!.decorView.findViewWithTag<android.widget.NumberPicker>("automation.count")
                        assertEquals(count,picker.value)
                        assertNotNull(dialog.window!!.decorView.findViewWithTag<Button>("automation.time.${count-1}"))
                        dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).performClick()
                    }
                }
            }
        }finally{prefs.edit().putString("scan_minutes",old).putLong("schedule_since",since).commit()}
    }

}
