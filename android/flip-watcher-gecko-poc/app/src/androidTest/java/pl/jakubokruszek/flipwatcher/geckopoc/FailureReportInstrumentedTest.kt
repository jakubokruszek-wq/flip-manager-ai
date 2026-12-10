package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.work.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class FailureReportInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    @Test fun failedSourceReportsBeforeNextCaptureWithoutRenderDiagnostics()=checkDelivery(0)
    @Test fun reportTransportFailureStaysQueuedAndDoesNotBlockNextSource()=checkDelivery(1)
    @Test fun reportDeliveryCancellationStillStopsTheWorker()=checkDelivery(2)
    @Test fun unreadableOldReportDoesNotBlockCurrentSourceEvidence()=checkDelivery(3)

    private fun checkDelivery(mode:Int)=runBlocking {
        val prefs=WatcherAutomation.preferences(context);val backup=prefs.all.toMap()
        val visible=WatcherAutomation.uiVisible;val oldGroups=WatcherGroups.active.toList()
        val catalog=context.getSharedPreferences("gecko_poc",Context.MODE_PRIVATE);val oldCatalog=catalog.getString("watcher_active_groups",null)
        val selected=WatcherGroups.configured.take(2);assertEquals(2,selected.size)
        val device="12345678-1234-1234-1234-123456789012"
        val credentials=WatcherLink.Credentials(device,"fixture-unused-credential")
        val request=java.util.UUID.randomUUID().toString();val slot=WatcherCaptureReport.cycle("manual/"+request)
        var captures=0;var attempted=0;var delivered=0
        val events=mutableListOf<String>()
        val factory=object:WorkerFactory(){
            override fun createWorker(appContext:Context,name:String,parameters:WorkerParameters):ListenableWorker =
                object:WatcherAutomationWorker(appContext,parameters){
                    override fun credentials(context:Context)=credentials
                    override fun groups(credentials:WatcherLink.Credentials)=selected
                    override fun appWindowsVisible()=false
                    override fun manualBackgroundReady()=true
                    override fun continueScan(context:Context){}
                    override fun scheduleFuture(context:Context){}
                    override fun recoverInterrupted(context:Context){}
                    override fun interruptionReason()=WorkInfo.STOP_REASON_CANCELLED_BY_APP
                    override fun send(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item):String=error("NO_BUSINESS_UPLOAD_EXPECTED")
                    override fun sendReport(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item){
                        val report=JSONObject(item.body)
                        if(report.getString("cycle")!=slot){events.add("old");return}
                        attempted++;events.add("report")
                        assertEquals("GROUP_RENDER_RETRY_FAILED",report.getString("issue"))
                        assertEquals(1,report.getJSONObject("stats").getInt("noticeReason"))
                        if(mode==1)throw java.io.IOException("synthetic delivery outage")
                        if(mode==2)throw CancellationException("synthetic cancellation")
                        delivered++
                    }
                    override suspend fun scan(group:WatcherGroup,progress:(String)->Unit):SavedResult {
                        captures++;events.add("capture")
                        if(captures==2){
                            assertEquals("Failure evidence must be attempted before the next source",1,attempted)
                            assertEquals(if(mode==0||mode==3)1 else 0,delivered)
                        }
                        throw RenderObservationFailure("GROUP_RENDER_RETRY_FAILED",mapOf("noticeReason" to 1),IllegalStateException("synthetic render failure"))
                    }
                }
        }
        try {
            context.deleteDatabase("watcher-outbox-v1.db")
            prefs.edit().clear().putBoolean("enabled",true).putLong("schedule_since",0).putString("requested_scan",request).commit()
            WatcherAutomation.uiVisible=false;assertFalse(RenderDiagnostics.enabled(context))
            // Startup drains only three old records. Current failures must outrank the two remaining.
            WatcherOutbox(context).use{q->repeat(5){
                q.report(device,"old-cycle",selected.first().key,WatcherCaptureReport.create(context,"old-cycle","fixture",selected.first(),null,"OLD_READ"))
                if(mode==3)q.writableDatabase.execSQL("UPDATE capture_reports SET body=X'00' WHERE slot='old-cycle'")
            }}
            val worker=androidx.work.testing.TestListenableWorkerBuilder<WatcherAutomationWorker>(context).setWorkerFactory(factory).build()
            val outcome=runCatching{worker.doWork()}
            if(mode==3)assertEquals(listOf("capture","report"),events.take(2))
            else assertEquals(listOf("old","old","old","capture","report"),events.take(5))
            if(mode==2){assertTrue(outcome.exceptionOrNull() is CancellationException);assertEquals(1,captures)}
            else {
                assertEquals(ListenableWorker.Result.success(),outcome.getOrThrow());assertEquals(2,captures)
                assertEquals("GROUP_RENDER_RETRY_FAILED",WatcherScanStatus.read(context).reason)
            }
            WatcherOutbox(context).use{q->
                q.readableDatabase.rawQuery("SELECT COUNT(*) FROM capture_reports WHERE slot=? AND sent=0",arrayOf(slot)).use{c->
                    assertTrue(c.moveToFirst());assertEquals(when(mode){1->2;2->1;else->0},c.getInt(0))
                }
                assertEquals(if(mode==2)1 else 2,q.cycleReports(slot).size)
            }
        }finally {
            WatcherAutomation.configure(context,false)
            val edit=prefs.edit().clear();for((k,v)in backup)when(v){is String->edit.putString(k,v);is Boolean->edit.putBoolean(k,v);is Long->edit.putLong(k,v);is Int->edit.putInt(k,v)};edit.commit()
            WatcherAutomation.uiVisible=visible;WatcherGroups.setActive(oldGroups)
            catalog.edit().putString("watcher_active_groups",oldCatalog).commit()
            context.deleteDatabase("watcher-outbox-v1.db")
        }
    }
}
