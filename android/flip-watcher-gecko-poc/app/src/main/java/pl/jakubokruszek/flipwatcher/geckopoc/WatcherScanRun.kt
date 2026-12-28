package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.work.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.Job
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.TimeUnit

import androidx.work.ListenableWorker.Result

/** Shared scan implementation for the foreground service and the fallback worker. */
internal open class WatcherScanRun(val applicationContext:Context,val id:java.util.UUID=java.util.UUID.randomUUID()) {
    private var manualBackgroundOnly=false
    private var manualWindowInterrupted=false
    private var activeSlot:String?=null
    private fun userStopped()=activeSlot?.let{ScanUserControl.isStopped(applicationContext,it)}==true
    internal open fun appWindowsVisible()=RenderComparisonVisibility.hasStartedActivity
    internal fun defaultManualBackgroundReady()=if(WatcherProcess.scanner)!appWindowsVisible()&&!WatcherEngineLifecycle.retiring else ManualScanHandoff.ready(appWindowsVisible())
    internal open fun manualBackgroundReady()=defaultManualBackgroundReady()
    private fun blockedByWindow():Boolean {
        val manualBlocked=manualBackgroundOnly&&!manualBackgroundReady()
        if(manualBlocked)manualWindowInterrupted=true
        return WatcherAutomation.uiVisible||manualBlocked||(WatcherProcess.scanner&&!WatcherEngineLifecycle.scanReady)
    }
    internal open fun networkReady()=true
    internal open fun networkRevision()=0L
    internal open fun interruptionReason()=-256
    internal open fun scheduleFuture(context:Context)=WatcherAutomation.scheduleNext(context)
    internal open fun recoverInterrupted(context:Context)=WatcherAutomation.recoverInterrupted(context)
    internal open fun continueScan(context:Context)=WatcherAutomation.continuation(context)
    internal open fun sourceTimeoutMs(remaining:Long)=minOf(235_000L,(remaining-30_000L).coerceAtLeast(1L))
    internal open fun credentials(context:Context)=WatcherLink.load(context)
    internal open fun send(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item)=WatcherUpload.send(credentials,item)
    internal open fun sendReport(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item)=WatcherUpload.report(credentials,item)
    internal open fun groups(credentials:WatcherLink.Credentials)=WatcherLink.sources(credentials,verifyDevice=true)
    internal open suspend fun scan(group:WatcherGroup,progress:(String)->Unit):SavedResult=defaultScan(group,progress)
    internal suspend fun defaultScan(group:WatcherGroup,progress:(String)->Unit):SavedResult {
        withContext(Dispatchers.IO){ScanMemoryDiagnostics.record(applicationContext,false)}
        return try {
            if(group.type=="PROFILE")ProfileWatcherScan(applicationContext).run(group,{!userStopped()&&!blockedByWindow()&&WatcherAutomation.enabled(applicationContext)},progress)
            else BackgroundWatcherScan(applicationContext).run(group,{!userStopped()&&!blockedByWindow()&&WatcherAutomation.enabled(applicationContext)},progress)
        } finally {
            withContext(NonCancellable+Dispatchers.IO){ScanMemoryDiagnostics.record(applicationContext,true)}
        }
    }
    open suspend fun doWork():Result {
        // Retain a kick/continuation that arrives while another source is unwinding.
        // WorkManager retries later; this job never waits behind the browser lock.
        if(!WatcherAutomation.lock.tryLock())return if(WatcherAutomation.enabled(applicationContext))Result.retry()else Result.success()
        return try{runWork()}finally{
            WatcherAutomation.lock.unlock()
            // A fresh request can arrive while the retired source is unwinding.
            // Its first kick may have met the lock; schedule again after release.
            if(userStopped()&&WatcherAutomation.preferences(applicationContext).getString("requested_scan",null)!=null)
                WatcherAutomation.onBackground(applicationContext)
        }
    }
    private suspend fun runWork():Result {
        val context=applicationContext
        if(!BuildConfig.LIVE_UPLOAD_ENABLED||!WatcherAutomation.enabled(context))return Result.success()
        return withContext(Dispatchers.IO){
            WatcherOutbox(context).use { queue ->
                val run=id.toString();var begun=false;var ticker:Job?=null
                fun begin(){if(!begun&&!userStopped()){WatcherAutomation.preferences(context).edit().remove("continuation_at").apply();WatcherScanStatus.begin(context,run){!userStopped()};begun=true;ticker=launch{while(isActive){WatcherScanStatus.beat(context,run);delay(5_000)}}}}
                var budgetReached=false;var retryNeeded=false;var networkPaused=false;var lastIssue=""
                try {
                    // Ordinary WorkManager jobs need no background-started foreground service.
                    // Stay below the ten-minute job limit and resume from durable group receipts.
                    val deadline=android.os.SystemClock.elapsedRealtime()+8*60*1000L
                    fun remaining()=deadline-android.os.SystemClock.elapsedRealtime()
                    withTimeout(9*60*1000L){
                        val prefs=WatcherAutomation.preferences(context)
                        val window=AutomationPolicy.current(Instant.now(),ZoneId.systemDefault(),WatcherAutomation.schedule(context))
                        val requested=prefs.getString("requested_scan",null)
                        manualBackgroundOnly=requested!=null&&prefs.getString(ManualScanHandoff.KEY,null)==requested
                        val windowKey=WatcherCaptureReport.cycle(window.key)
                        val slot=if(requested==null)windowKey else WatcherCaptureReport.cycle("manual/"+requested)
                        activeSlot=slot
                        if(userStopped())return@withTimeout
                        fun pauseForAuth(reason:String):Boolean {
                            if(reason !in setOf("LOGIN_REQUIRED","CHECKPOINT","CAPTCHA"))return false
                            check(prefs.edit().putString("auth_pause_slot",slot).putString("auth_pause_reason",reason).commit())
                            return true
                        }
                        val credentials=credentials(context)?:error("PAIRING_REQUIRED")
                        if(!WatcherUpload.nativeFixtureMode&&!GeckoHost.fixtureRuntimeAllowed&&WatcherProcess.scanner){
                            runCatching{SavedCleanup.applyServerEvents(context,WatcherUpload.historyChanges(credentials,prefs.getLong("last_cleanup_event",0)))}.onFailure{queue.log("HISTORY_CLEANUP_SYNC_RETRY")}
                            val cutoff=System.currentTimeMillis()-14*86400000L
                            queue.retainHistory(cutoff)
                            for(source in (WatcherGroups.configured+WatcherSources.active).distinctBy{it.key}.filter{it.type=="GROUP"}){val archive=ResultArchive(context,source.id);if((archive.load()?.savedAt?:Long.MAX_VALUE)<cutoff)archive.delete()}
                        }
                        check(prefs.edit().putString("capture_cycle",slot).commit())
                        val scheduleDue=requested!=null||window.at.toEpochMilli()>=prefs.getLong("schedule_since",0)
                        val reopened=queue.reopenNetworkFailures(slot)
                        val windowReopened=if(slot==windowKey)reopened else queue.reopenNetworkFailures(windowKey)
                        if(windowReopened>0&&prefs.getString("completed_slot",null)==windowKey)
                            check(prefs.edit().remove("completed_slot").putBoolean("completed_capture_ok",false).commit())
                        // Diagnostics retry independently and never prevent business queue delivery.
                        suspend fun deliverReport():Boolean {
                            return try {
                                if(userStopped())return false
                                val diagnostic=queue.nextReport(credentials.deviceId,slot)?:return false
                                sendReport(credentials,diagnostic);queue.reportSent(diagnostic.id);true
                            }catch(e:CancellationException){throw e}catch(_:Exception){false}
                        }
                        for(attempt in 0 until 3)if(!deliverReport())break
                        val alreadyCompleted=requested==null&&prefs.getString("completed_slot",null)==slot
                        if(!scheduleDue&&!queue.hasDue(credentials.deviceId,System.currentTimeMillis())){WatcherScanStatus.checked(context,"WINDOW_NOT_DUE");return@withTimeout}
                        if(alreadyCompleted&&!queue.hasDue(credentials.deviceId,System.currentTimeMillis())){WatcherScanStatus.checked(context,if(prefs.getBoolean("completed_capture_ok",false))"SLOT_COMPLETED"else"SLOT_PARTIAL");return@withTimeout}
                        begin()
                        suspend fun flush(){
                            repeat(220){
                                currentCoroutineContext().ensureActive()
                                if(!WatcherAutomation.enabled(context))return
                                if(remaining()<30_000){budgetReached=true;return}
                                val item=queue.next(credentials.deviceId,System.currentTimeMillis())?:return
                                val held=runCatching {
                                    val body=org.json.JSONObject(item.body);val group=body.getString("groupId")
                                    val row=SavedResultCodec.rows(org.json.JSONArray().put(body.getJSONObject("row")),group,true,body.optString("sourceType")=="PROFILE")?.singleOrNull()?:error("QUALITY_INVALID")
                                    OfferQuality.reason(row,body.getJSONArray("photos").length(),body.optString("postText").takeIf{body.opt("postText") is String})
                                }.getOrElse{"QUALITY_INVALID"}
                                if(held!=null){queue.hold(item,held);return@repeat}
                                WatcherScanStatus.update(context,run){it.copy(phase="UPLOADING")}
                                try{val receipt=send(credentials,item);queue.acknowledge(item.id,receipt);queue.log("UPLOAD_ACK");WatcherScanStatus.update(context,run){it.copy(uploads=it.uploads+1)}}
                                catch(e:WatcherUpload.HttpFailure){
                                    queue.defer(item,e.status in 400..499&&e.status !in setOf(408,429))
                                    lastIssue="UPLOAD_HTTP_"+e.status;queue.log(lastIssue)
                                    if(e.status in setOf(401,403))throw e
                                }catch(e:CancellationException){throw e}
                                catch(_:Exception){queue.defer(item);lastIssue="UPLOAD_RETRY";queue.log(lastIssue);return}
                            }
                        }
                        if(!networkReady()){begin();networkPaused=true;WatcherScanStatus.finish(context,run,"RETRY","NETWORK_UNAVAILABLE");return@withTimeout}
                        flush()
                        if(prefs.getString("auth_pause_slot",null)==slot){
                            budgetReached=false
                            WatcherScanStatus.finish(context,run,"PARTIAL",prefs.getString("auth_pause_reason",null)?:"LOGIN_REQUIRED")
                            return@withTimeout
                        }
                        // Uploads use frozen snapshots and do not own the browser: drain even with UI visible.
                        if(alreadyCompleted||!scheduleDue||budgetReached){WatcherScanStatus.finish(context,run,if(budgetReached)"RETRY"else"UPLOAD_DONE",if(budgetReached)"BATCH_CONTINUE"else lastIssue);return@withTimeout}
                        if(blockedByWindow()){queue.log("WAITING_FOR_BACKGROUND");WatcherScanStatus.finish(context,run,"WAITING_UI","WAITING_FOR_BACKGROUND");return@withTimeout}
                        val groups=groups(credentials)
                        WatcherSources.setActive(groups)
                        WatcherScanSummary.start(context,slot,groups)
                        val groupCache=org.json.JSONObject().put("version",1).put("groups",org.json.JSONArray(groups.filter{it.type=="GROUP"}.map{org.json.JSONObject().put("groupId",it.id).put("url",it.url).put("name",it.name)})).toString()
                        check(WatcherPreferences.get(context,"gecko_poc").edit().putString("watcher_active_groups",groupCache).commit())
                        // Start every new cycle at source 1. Durable receipts alone
                        // select the first unfinished source on continuation.
                        val ordered=groups
                        val activeKeys=groups.map{it.key}.toSet()
                        fun progressCounts()=ScanSourceProgress.count(activeKeys,queue.scannedSources(slot),queue.attemptedSources(slot))
                        fun updateCounts(change:(ScanState)->ScanState={it}){
                            val counts=progressCounts()
                            WatcherScanStatus.update(context,run){change(it).copy(total=groups.size,done=counts.closed,attempted=counts.attempted,retrying=counts.retrying)}
                        }
                        updateCounts()
                        for(group in ordered){
                            manualWindowInterrupted=false
                            currentCoroutineContext().ensureActive()
                            if(userStopped()||blockedByWindow()||!WatcherAutomation.enabled(context))break
                            if(queue.scanned(slot,group.key))continue
                            if(!networkReady()){networkPaused=true;lastIssue="NETWORK_UNAVAILABLE";break}
                            // Start a source only when its full 235-second allowance plus
                            // the 30-second delivery reserve fits in this batch.
                            if(remaining()<265_000){budgetReached=true;break}
                            queue.log((if(group.type=="PROFILE")"PROFILE_"else"GROUP_")+(groups.indexOf(group)+1))
                            check(prefs.edit().putString("last_attempted_source",group.key).commit())
                            queue.log("SCAN_STARTED")
                            WatcherScanStatus.update(context,run){it.copy(phase="LOADING",group=(if(group.type=="PROFILE")"Profil: "else "")+group.name,position=groups.indexOf(group)+1,reason="",groupStarted=System.currentTimeMillis())}
                            val networkBefore=networkRevision()
                            val groupClock=android.os.SystemClock.elapsedRealtime()
                            try {
                            val scanned=withTimeoutOrNull(sourceTimeoutMs(remaining())){
                                scan(group){phase->WatcherScanStatus.update(context,run){it.copy(phase=phase)}}
                            }?:error("SOURCE_TIMEOUT")
                            if(userStopped())break
                            WatcherScanStatus.update(context,run){it.copy(phase="SAVING")}
                            val offers=scanned.rows.filter(OfferQuality::queueCandidate)
                            val ids=offers.map{it.postId}.toSet()
                            val result=scanned.copy(rows=offers,photos=scanned.photos.filter{it.postId in ids})
                            if(result.rows.isNotEmpty()){
                                // The encrypted automation database is independent: manual archives remain byte-for-byte intact.
                                // Frozen independent encrypted copies survive later scans and process death.
                                queue.enqueue(credentials.deviceId,group,result)
                            }
                            val issue=WatcherCaptureReport.issue(scanned)
                            WatcherScanSummary.source(context,slot,group,result.rows.size,issue)
                            val prior=queue.attemptedSources(slot).contains(group.key)
                            val evidence=WatcherCaptureReport.create(context,slot,run,group,scanned,issue,android.os.SystemClock.elapsedRealtime()-groupClock,queue.transferCounts())
                            queue.report(credentials.deviceId,slot,group.key,evidence)
                            if(pauseForAuth(issue)){lastIssue=issue;deliverReport();break}
                            // One bounded retry for degraded capture; do not spin forever on the same source.
                            if(SourceRetryPolicy.closeCapture(issue,prior)){queue.completeScan(slot,group.key);if(requested!=null)queue.completeScan(windowKey,group.key)}
                            else{lastIssue=issue;queue.log(issue)}
                            deliverReport()
                            queue.log("SCAN_SAVED",result.rows.size)
                            updateCounts{it.copy(posts=it.posts+result.rows.size,photos=it.photos+result.photos.size)}
                            flush()
                            }catch(e:Exception){
                                if(userStopped())break
                                // A source's own timeout must not cancel the entire cycle.
                                // Parent cancellation (including Android stopping the work) still propagates.
                                if(e is CancellationException){
                                    currentCoroutineContext().ensureActive()
                                    if(e !is TimeoutCancellationException)throw e
                                }
                                if(e is WatcherUpload.HttpFailure&&e.status in setOf(401,403))throw e
                                lastIssue=if(blockedByWindow()||manualWindowInterrupted)"WAITING_FOR_BACKGROUND"else WatcherAutomation.errorCode(e)
                                if((!networkReady()||networkRevision()!=networkBefore)&&lastIssue !in setOf("LOGIN_REQUIRED","CAPTCHA","CHECKPOINT"))lastIssue="NETWORK_UNAVAILABLE"
                                queue.log(lastIssue)
                                WatcherScanSummary.source(context,slot,group,null,lastIssue)
                                val hadAttempt=queue.attemptedSources(slot).contains(group.key)
                                val evidence=WatcherCaptureReport.create(context,slot,run,group,null,lastIssue,android.os.SystemClock.elapsedRealtime()-groupClock,queue.transferCounts(),(e as? ProfileReadFailure)?.stats?:(e as? RenderObservationFailure)?.stats?:emptyMap())
                                runCatching{queue.report(credentials.deviceId,slot,group.key,evidence)}
                                deliverReport()
                                if(pauseForAuth(lastIssue))break
                                if(SourceRetryPolicy.closeFailure(lastIssue,hadAttempt)){queue.completeScan(slot,group.key);if(requested!=null)queue.completeScan(windowKey,group.key)}
                                updateCounts{it.copy(phase="PREPARING",reason=lastIssue)}
                                if(SourceRetryPolicy.pauseForNetwork(lastIssue)){networkPaused=true;break}
                                // A single unavailable group cannot starve every later source.
                                if(e.message in setOf("LOGIN_REQUIRED","CHECKPOINT","CAPTCHA"))break
                            }
                        }
                        val captureOk=queue.cycleReports(slot).let{r->r.size==groups.size&&r.all{it.optString("issue").isEmpty()}}
                        val allDone=groups.isNotEmpty()&&groups.all{queue.scanned(slot,it.key)}
                        if(!userStopped()&&!blockedByWindow()&&WatcherAutomation.enabled(context)){
                            if(groups.isEmpty()){lastIssue="NO_ACTIVE_GROUPS";queue.log(lastIssue)}
                            if(groups.isNotEmpty()&&groups.all{queue.scanned(windowKey,it.key)})check(prefs.edit().putString("completed_slot",windowKey).putBoolean("completed_capture_ok",captureOk).commit())
                            if(allDone&&requested!=null&&prefs.getString("requested_scan",null)==requested)
                                check(prefs.edit().remove("requested_scan").commit())
                        }
                        if(userStopped())return@withTimeout
                        retryNeeded=!networkPaused&&!allDone&&!blockedByWindow()&&WatcherAutomation.enabled(context)&&groups.isNotEmpty()&&lastIssue !in setOf("LOGIN_REQUIRED","CHECKPOINT","CAPTCHA")
                        val reason=when{!WatcherAutomation.enabled(context)->"AUTOMATION_DISABLED";blockedByWindow()->"WAITING_FOR_BACKGROUND";networkPaused->if(lastIssue=="NETWORK_UNAVAILABLE")lastIssue else "NETWORK_DNS_UNAVAILABLE";budgetReached->"BATCH_CONTINUE";allDone&&!captureOk->"CAPTURE_PARTIAL";else->lastIssue}
                        val phase=when{!WatcherAutomation.enabled(context)->"ERROR";allDone&&captureOk->"DONE";allDone->"PARTIAL";blockedByWindow()->"WAITING_UI";networkPaused||budgetReached||retryNeeded->"RETRY";else->"PARTIAL"}
                        WatcherScanStatus.finish(context,run,phase,reason)
                    }
                    if(!userStopped()&&(budgetReached||retryNeeded)){
                        if(budgetReached)queue.log("BATCH_CONTINUE")
                        continueScan(context)
                    }
                    if(networkPaused)Result.retry()else Result.success()
                }catch(e:TimeoutCancellationException){
                    currentCoroutineContext().ensureActive()
                    if(userStopped())return@use Result.success()
                    queue.log("BATCH_CONTINUE")
                    if(begun)WatcherScanStatus.finish(context,run,"RETRY","BATCH_CONTINUE")
                    continueScan(context)
                    Result.success()
                }catch(e:CancellationException){
                    val stopped=interruptionReason()
                    queue.log("WORK_STOP_"+stopped.toString().replace("-","NEG_"))
                    val recover=begun&&!userStopped()&&WatcherAutomation.enabled(context)&&stopped!=WorkInfo.STOP_REASON_CANCELLED_BY_APP
                    val reason=when(stopped){
                        WorkInfo.STOP_REASON_CONSTRAINT_CONNECTIVITY->"INTERRUPTED_NETWORK"
                        WorkInfo.STOP_REASON_TIMEOUT->"INTERRUPTED_TIMEOUT"
                        WorkInfo.STOP_REASON_QUOTA->"INTERRUPTED_QUOTA"
                        WorkInfo.STOP_REASON_CANCELLED_BY_APP->"INTERRUPTED_CANCELLED"
                        else->"INTERRUPTED"
                    }
                    // Cancellation still propagates to WorkManager. A pending retry
                    // must not be shown as a terminal scan error or lose receipts.
                    if(recover){
                        recoverInterrupted(context)
                        WatcherScanStatus.finish(context,run,"RETRY",reason)
                    }else if(begun&&!userStopped())WatcherScanStatus.finish(context,run,"ERROR",if(!WatcherAutomation.enabled(context))"AUTOMATION_DISABLED"else reason)
                    throw e
                }
                catch(e:Exception){if(userStopped())return@use Result.success();val reason=if(e is WatcherUpload.HttpFailure)"UPLOAD_HTTP_"+e.status else WatcherAutomation.errorCode(e);queue.log(reason);begin();WatcherScanStatus.finish(context,run,"ERROR",reason);Result.retry()}
                finally{ticker?.cancel();runCatching{scheduleFuture(context)}}
            }
        }
    }
}
