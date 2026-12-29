package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.view.MotionEvent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.mozilla.geckoview.GeckoDisplay
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import java.util.UUID

/** Phone-only Gecko session using the existing profile, parser, document proofs and photo binding. */
class BackgroundWatcherScan(private val context:Context) {
    suspend fun run(group:WatcherGroup,alive:()->Boolean,progress:(String)->Unit={}):SavedResult=BackgroundLoadRetry.run("GROUP",alive,progress){runTarget(group,group.url,false,alive,progress)}
    internal suspend fun runFixture(target:String,forceSurfaceRefresh:Boolean=false,suppressRenderEvidence:Boolean=false,alive:()->Boolean):SavedResult {
        require(java.net.URI(target).host=="127.0.0.1")
        return runTarget(WatcherGroup(FIXTURE_GROUP_ID,"Fixture"),target,true,alive,forceSurfaceRefresh=forceSurfaceRefresh,suppressRenderEvidence=suppressRenderEvidence)
    }
    internal suspend fun runFixtureWithRecovery(target:String,alive:()->Boolean,
                                              configureChannel:(Int,CollectorChannel)->Unit,
                                              cleaned:(Int)->Unit={}):SavedResult {
        require(java.net.URI(target).host=="127.0.0.1")
        var attempt=0
        return BackgroundLoadRetry.run("GROUP",alive){
            val current=++attempt
            try{runTarget(WatcherGroup(FIXTURE_GROUP_ID,"Fixture"),target,true,alive,fixtureChannel={configureChannel(current,it)})}
            finally{cleaned(current)}
        }
    }
    private suspend fun runTarget(group:WatcherGroup,target:String,fixture:Boolean,alive:()->Boolean,progress:(String)->Unit={},forceSurfaceRefresh:Boolean=false,fixtureChannel:((CollectorChannel)->Unit)?=null,suppressRenderEvidence:Boolean=false):SavedResult=withContext(Dispatchers.Main){
        withTimeout(if(fixture)300_000 else 240_000){
            val sourceDeadline=android.os.SystemClock.elapsedRealtime()+235_000L
            check(alive())
            val browser=GeckoSession()
            val observation=RenderDiagnostics.begin(context,"GROUP");RenderDiagnostics.attach(browser,observation)
            var surfaceResets=0
            val images=DesktopThumbnails(50)
            progress("LOADING")
            var observer:Job?=null
            var gate:DesktopTrial?=null
            var current:String?=null;var initial=true;val load=BackgroundDocumentLoad("GROUP")
            val channel=CollectorChannel(browser,fixtureMode=fixture)
            var surface:BackgroundViewport?=null
            var feedClosed=false
            fun releaseFeed(){
                if(feedClosed)return
                observer?.cancel()
                browser.navigationDelegate=null
                browser.progressDelegate=null
                runCatching{channel.close()}
                runCatching{surface?.close()}
                runCatching{browser.stop()}
                runCatching{browser.setActive(false)}
                runCatching{browser.close()}.onSuccess{feedClosed=true}
            }
            fun live()=alive()&&load.reason==null
            fun frames()=if(fixture&&suppressRenderEvidence)0 else surface?.renderedFrames?:0
            browser.navigationDelegate=object:GeckoSession.NavigationDelegate {
                override fun onLoadRequest(s:GeckoSession,r:GeckoSession.NavigationDelegate.LoadRequest):GeckoResult<org.mozilla.geckoview.AllowOrDeny>? {
                    val newWindow=r.target==GeckoSession.NavigationDelegate.TARGET_WINDOW_NEW
                    val rejected=if(initial&&r.uri=="about:blank")null else BackgroundNavigationPolicy.rejection(r.uri,group.id,if(fixture)target else null)
                    val allowed=live()&&!newWindow&&!r.hasUserGesture&&if(initial)rejected==null else gate?.request(r.uri,r.isRedirect,newWindow,r.hasUserGesture)==true
                    if(!allowed)load.reject(rejected?:"GROUP_CONTEXT_REJECTED")
                    return GeckoResult.fromValue(if(allowed)org.mozilla.geckoview.AllowOrDeny.ALLOW else org.mozilla.geckoview.AllowOrDeny.DENY)
                }
                override fun onLocationChange(s:GeckoSession,u:String?,permissions:MutableList<GeckoSession.PermissionDelegate.ContentPermission>,gesture:Boolean){
                    if(initial&&(u==null||u=="about:blank"))return
                    current=u
                    if(initial){u?.let{BackgroundNavigationPolicy.rejection(it,group.id,if(fixture)target else null)}?.let{load.reject(it)}}
                    else if(gate?.location(u)!=true)load.reject("GROUP_CONTEXT_REJECTED")
                }
                override fun onLoadError(s:GeckoSession,u:String?,e:org.mozilla.geckoview.WebRequestError):GeckoResult<String>?{load.failed(u,e.category,e.code);return null}
            }
            browser.progressDelegate=object:GeckoSession.ProgressDelegate {
                override fun onPageStart(s:GeckoSession,u:String){load.started()}
                override fun onPageStop(s:GeckoSession,success:Boolean){load.stopped(success)}
            }
            try {
                channel.attach(GeckoHost.collectorExtension(context));check(live())
                check(fixture||fixtureChannel==null){"FIXTURE_ONLY"};if(fixture)fixtureChannel?.invoke(channel)
                DesktopSessionPreview.applyDesktop(browser)
                browser.open(GeckoHost.runtime(context));surface=BackgroundViewport(browser,observation)
                browser.setActive(true);browser.setFocused(true);browser.loadUri(target)
                val until=android.os.SystemClock.elapsedRealtime()+(if(fixture)90_000 else 35_000)
                while(live()&&android.os.SystemClock.elapsedRealtime()<until){
                    if(current!=null&&load.ready&&channel.isConnected&&channel.connectedUrl==current){
                        val probe=channel.probe(1000)
                        if((probe?.passwordInputs?:0)>0){load.reject("LOGIN_REQUIRED");break}
                        if(probe?.readyState in setOf("interactive","complete"))break
                    }
                    delay(200)
                }
                check(live()&&current!=null&&load.ready&&channel.isConnected&&channel.connectedUrl==current){load.reason?:"GROUP_NOT_READY"}
                val actualTarget=checkNotNull(current)
                val initialGeneration=channel.connectionGeneration
                fun documentReady()=live()&&load.ready&&current==actualTarget&&channel.connectionGeneration==initialGeneration&&channel.connectedUrl==actualTarget
                val frameUntil=android.os.SystemClock.elapsedRealtime()+2500
                while(!forceSurfaceRefresh&&documentReady()&&frames()==0&&android.os.SystemClock.elapsedRealtime()<frameUntil)delay(50)
                if(documentReady()&&(forceSurfaceRefresh||frames()==0)){
                    // Match the proven profile recovery: only a delivered frame
                    // on the replacement surface counts as rendering evidence.
                    browser.setFocused(false);browser.setActive(false)
                    checkNotNull(surface).close();surface=BackgroundViewport(browser,observation);surfaceResets++
                    browser.setActive(true);browser.setFocused(true)
                    val freshUntil=android.os.SystemClock.elapsedRealtime()+5000
                    while(documentReady()&&frames()==0&&android.os.SystemClock.elapsedRealtime()<freshUntil)delay(50)
                }
                check(documentReady()){load.reason?:"GROUP_NOT_READY"}
                // Rendering is mandatory for pixels, not independently bound text.
                val rendered=frames()>0
                val trial=DesktopTrial(actualTarget,{android.os.SystemClock.elapsedRealtime()},fixture,groupId=group.id,allowRootQuery=true,automatic=true)
                gate=trial;initial=false;check(trial.begin(true));val nonce=UUID.randomUUID().toString()
                observer=launch{var last="";while(true){val phase=if(trial.phase==DesktopTrial.Phase.READING)"READING"else"LOADING";if(phase!=last){last=phase;progress(phase)};delay(500)}}
                channel.viewportBridge=DesktopViewportBridge(checkNotNull(surface),nonce,images,{live()&&trial.active&&trial.phase==DesktopTrial.Phase.READING},background=true,capturesEnabled=rendered)
                val result=DesktopSessionPreview.run(browser,channel,trial,nonce,actualTarget,{current},{load.ready&&live()},fastScroll=true,fixture=fixture,groupId=group.id,alive=::live,includePostText=true,windowMs=150_000)
                if(live()&&result.reason=="NOTICE_BLOCKED"){
                    val audit=result.reply?.stats.orEmpty().filterKeys{it in setOf("noticeDetected","noticeReason","noticeModals","noticeVisible","noticeNameSource")}
                    throw RenderObservationFailure("SCAN_NOTICE_BLOCKED",audit,IllegalStateException("SCAN_NOTICE_BLOCKED"))
                }
                check(live()&&result.reason=="DONE"){load.reason?:"SCAN_"+result.reason}
                val sourceRows=checkNotNull(result.reply).rows
                fun feedCrops(id:String)=images.ocrRows(id).ifEmpty{images.uploadRows(id)}
                val ocrAudit=mutableMapOf<String,Int>()
                fun recordOcr(id:String,event:String){
                    val index=sourceRows.indexOfFirst{it.postId==id}
                    if(index !in 0..49)return
                    val key="ocr"+event.replaceFirstChar{it.uppercase()}+(if(index<25)"Low" else "High")
                    ocrAudit[key]=(ocrAudit[key]?:0) or (1 shl (index%25))
                }
                val hints=mutableMapOf<String,PosterSignals>()
                val ambiguous=mutableSetOf<String>()
                fun note(id:String,text:String):String {
                    val signal=PosterSignals.read(text)?:return text
                    val old=hints[id]
                    if(old!=null&&((old.area!=null&&signal.area!=null&&old.area!=signal.area)||
                        (old.rooms!=null&&signal.rooms!=null&&old.rooms!=signal.rooms)))ambiguous.add(id)
                    if(old==null||signal.score>old.score)hints[id]=signal
                    return text
                }
                val firstImages=mutableMapOf<String,Bitmap>()
                val feedRows=BackgroundPosterOcr.run(sourceRows,::live,{feedCrops(it).size},
                    read={id,slot->feedCrops(id).getOrNull(slot)?.let{crop->
                        val owned=if(crop.width<=192&&crop.height<=144)
                            Bitmap.createScaledBitmap(crop,crop.width*3,crop.height*3,true)
                        else crop.copy(Bitmap.Config.ARGB_8888,false)
                        owned?.let{if(!fixture&&slot==0)firstImages[id]=crop;note(id,LocalOcr.readOwned(it))}
                    }},
                    project={id,texts->GeckoHost.background.ocrFields(id,texts,true,group.id)},
                    now={android.os.SystemClock.elapsedRealtime()},progress=progress,
                    retryPoster={id->feedCrops(id).firstOrNull()?.let{note(id,LocalOcr.readOwned(LocalOcr.posterCopy(it)))}},audit=::recordOcr)
                check(live()){load.reason?:"CANCELLED"}
                channel.viewportBridge?.close()
                // Reuse the source deadline for exact-permalink recovery and new crops.
                browser.setFocused(false);browser.setActive(false)
                // The exact-bound crops and reply are owned by this scan. Release the
                // feed renderer before allocating a second full Gecko display.
                releaseFeed()
                check(live()){load.reason?:"CANCELLED"}
                val interior=LocalInterior()
                val visualDeadline=sourceDeadline-BackgroundMissingPhotoPolicy.SAVE_RESERVE_MS
                if(!fixture)interior.analyze(feedRows.map{it.postId},::feedCrops,::live,visualDeadline)
                val feedText=checkNotNull(result.reply).postTexts
                val missing=feedRows.filter{feedText[it.postId].isNullOrBlank()}.map{it.postId}.toSet()
                val recovery=BackgroundMissingPhotoScan(context,interior.scores+hints.mapValues{it.value.score},missing)
                val detailStats=if(fixture||!rendered)emptyMap()else recovery.run(group.id,feedRows,images,sourceDeadline,::live,progress)
                val texts=feedText.toMutableMap()
                var remaining=64000-texts.values.sumOf{it.length}
                val enriched=feedRows.map{row->
                    val detail=recovery.recovered[row.postId]?:return@map row
                    val merged=BackgroundPosterOcr.merge(row,detail.row)
                    val body=detail.ownText
                    if(OfferQuality.confirmedSale(merged)&&body!=null&&body.length in 25..minOf(12000,remaining)&&row.postId !in texts){
                        texts[row.postId]=body
                        remaining-=body.length
                    }
                    if(row.postId in ambiguous)merged else hints[row.postId]?.completeConfirmed(merged)?:merged
                }
                val budget=sourceDeadline-android.os.SystemClock.elapsedRealtime()-BackgroundMissingPhotoPolicy.SAVE_RESERVE_MS
                val fresh=enriched.filter{it.postId in recovery.captured}
                val projected=if(fresh.isEmpty()||budget<=0)emptyList() else kotlinx.coroutines.withTimeoutOrNull(minOf(budget,12000L)){
                    fun crops(id:String)=images.ocrRows(id).ifEmpty{images.rows(id)}
                    BackgroundPosterOcr.run(fresh,::live,{crops(it).size},
                        read={id,slot->crops(id).getOrNull(slot)?.copy(Bitmap.Config.ARGB_8888,false)?.let{LocalOcr.readOwned(it)}},
                        project={id,values->GeckoHost.background.ocrFields(id,values,true,group.id)},
                        now={android.os.SystemClock.elapsedRealtime()},progress=progress)
                }.orEmpty()
                if(!fixture)interior.analyze(fresh.map{it.postId},{images.ocrRows(it).ifEmpty{images.rows(it)}},::live,visualDeadline)
                val byId=projected.associateBy{it.postId}
                val rows=enriched.map{byId[it.postId]?:it}
                check(live()){load.reason?:"CANCELLED"}
                if(firstImages.isNotEmpty())withContext(Dispatchers.IO){
                    runCatching{WatcherOutbox(context).use{db->
                        for((index,row) in rows.withIndex()){
                            if(android.os.SystemClock.elapsedRealtime()>=sourceDeadline-5000L)break
                            val crop=firstImages[row.postId]?:continue
                            if(crop.isRecycled||row.intent!="UNKNOWN")continue
                            val mask=ocrAudit[if(index<25)"ocrTextLow" else "ocrTextHigh"]?:0
                            val suffix=if(index<25)"Low" else "High"
                            val error=listOf("Init","Busy","Timeout","Error").firstOrNull{kind->
                                ((ocrAudit["ocr"+kind+suffix]?:0) and (1 shl (index%25)))!=0
                            }
                            OcrGallery.keep(db,group,row,crop,(mask and (1 shl (index%25)))!=0,error)
                        }
                    }}
                }
                val photos=BackgroundPhotoEncoding.encode(rows,images)
                check(live()){load.reason?:"CANCELLED"}
                val counts=channel.lastViewportCaptureCounts
                val keys=listOf("groupCaptureAttempts","groupCaptureInactive","groupCaptureAspect","groupCaptureFrame","groupCaptureLate","groupCaptureError","groupCapturePending","groupCaptureCommitted")
                SavedResult(System.currentTimeMillis(),rows,emptyList(),photos,texts,
                    checkNotNull(result.reply).stats+detailStats+interior.stats()+mapOf("saleTextsRecovered" to (texts.size-feedText.size),"saleTextsMissing" to rows.count{OfferQuality.confirmedSale(it)&&it.postId !in texts})+ocrAudit+mapOf("dataNoText" to rows.count{it.qualification=="NO_TEXT"})+keys.mapIndexed{i,key->key to counts.getOrElse(i){0}}.toMap()+mapOf("groupRenderedFrames" to frames(),"groupSurfaceResets" to surfaceResets,"groupRenderTextFallback" to if(rendered)0 else 1,"groupReaderErrors" to checkNotNull(surface).acquisitionErrors,"renderRuntimePaused" to (GeckoBackgroundLease.snapshot()["runtimePaused"]?:0))+(if(fixture&&observation!=null&&RenderDiagnostics.enabled(context))observation.snapshot()else emptyMap()))
            }catch(e:Exception){throw RenderDiagnostics.failure(context,"GROUP",e,observation,surface,surfaceResets)}finally {
                releaseFeed()
                images.clear()
            }
        }
    }
}

/** Render target, never a screenshot of another app. Only exact-bound image crops leave RAM. */
internal class BackgroundViewport(private val browser:GeckoSession,private val observation:RenderObservation?=null,override val width:Int=1080,override val height:Int=1920):WatcherViewport,AutoCloseable {
    init { require(width in 128..2160&&height in 128..2160) }
    private var closed=false
    @Volatile internal var renderedFrames:Int=0;private set
    @Volatile internal var acquisitionErrors:Int=0;private set
    private val thread=HandlerThread("watcher-render").apply{start()}
    private val reader=ImageReader.newInstance(width,height,PixelFormat.RGBX_8888,2).apply{
        setOnImageAvailableListener({reader->runCatching{observation?.available();reader.acquireLatestImage()?.let{image->renderedFrames=(renderedFrames+1).coerceAtMost(100_000_000);observation?.acquired();image.close()}}.onFailure{acquisitionErrors=(acquisitionErrors+1).coerceAtMost(100_000_000);observation?.acquisitionFailed(when(it){is IllegalStateException->1;is UnsupportedOperationException->2;is RuntimeException->3;else->4})}},Handler(thread.looper))
    }
    private val display=browser.acquireDisplay().apply{surfaceChanged(GeckoDisplay.SurfaceInfo.Builder(reader.surface).size(width,height).build())}
    internal val surfaceValid get()=!closed&&reader.surface.isValid
    override val isShown get()=!closed
    override fun hasWindowFocus()=!closed
    override fun onGenericMotionEvent(event:MotionEvent):Boolean {if(closed)return false;browser.panZoomController.onMotionEvent(event);return true}
    override fun capturePixels():GeckoResult<Bitmap> = display.capturePixels()
    override fun close(){if(closed)return;closed=true;runCatching{display.surfaceDestroyed()};runCatching{browser.releaseDisplay(display)};reader.close();thread.quitSafely()}
}
