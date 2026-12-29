package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession

/** One fresh document per exact saved group permalink. Recover only exact, independently confirmed sales. */
internal class BackgroundMissingPhotoScan(private val context:Context,private val posterScores:Map<String,Int> = emptyMap(),private val needsText:Set<String> = emptySet()) {
    val recovered=mutableMapOf<String,ReviewPostReply>()
    val captured=mutableSetOf<String>()

    suspend fun run(group:String,rows:List<DesktopRow>,images:DesktopThumbnails,sourceDeadline:Long,
                    alive:()->Boolean,progress:(String)->Unit={}):Map<String,Int> =
        runTargets(group,rows,images,sourceDeadline,alive,progress,null)

    internal suspend fun runFixture(group:String,rows:List<DesktopRow>,images:DesktopThumbnails,sourceDeadline:Long,
                                    alive:()->Boolean,origin:String):Map<String,Int> {
        val u=java.net.URI(origin);require(u.scheme=="http"&&u.host=="127.0.0.1"&&u.rawPath.isNullOrEmpty()&&u.rawQuery==null&&u.rawUserInfo==null)
        return runTargets(group,rows,images,sourceDeadline,alive,{},origin)
    }
    private suspend fun runTargets(group:String,rows:List<DesktopRow>,images:DesktopThumbnails,sourceDeadline:Long,
                                   alive:()->Boolean,progress:(String)->Unit,fixtureOrigin:String?):Map<String,Int> = withContext(Dispatchers.Main){
        // Store only bounded, group-scoped fingerprints. No post text, URLs or photos.
        val rotation=if(fixtureOrigin==null)context.getSharedPreferences("detail_rotation",Context.MODE_PRIVATE) else null
        val key="recent/$group"
        val recent=rotation?.getString(key,null).orEmpty().split(',').filter{it.length==64}.takeLast(100).toMutableList()
        val hashes=mutableMapOf<String,String>()
        fun fingerprint(id:String)=hashes.getOrPut(id){AutomationPolicy.digest("$group/$id".toByteArray())}
        val stats=BackgroundMissingPhotoPolicy.run(rows,group,{images.rows(it).isNotEmpty()},sourceDeadline,alive,
            {android.os.SystemClock.elapsedRealtime()},rank={recent.indexOf(fingerprint(it))},scores=posterScores,needsText=needsText){row,attempt->
            val hash=fingerprint(row.postId)
            recent.remove(hash);recent.add(hash)
            rotation?.edit()?.putString(key,recent.takeLast(100).joinToString(","))?.apply()
            progress("READING")
            val target=fixtureOrigin?.let{"$it/groups/$group/posts/${row.postId}/"}?:row.permalink
            capture(group,row,target,images,fixtureOrigin!=null,alive,attempt)
        }
        stats
    }
    internal suspend fun captureFixture(group:String,row:DesktopRow,target:String,images:DesktopThumbnails,alive:()->Boolean)=
        withContext(Dispatchers.Main){require(java.net.URI(target).host=="127.0.0.1");capture(group,row,target,images,true,alive,PhotoDetailAttempt())}

    private suspend fun capture(group:String,row:DesktopRow,target:String,images:DesktopThumbnails,fixture:Boolean,alive:()->Boolean,attempt:PhotoDetailAttempt):Boolean {
        if(!alive()||!ReviewDataGate.matches(target,group,row.postId,fixture))return attempt.finish(PhotoDetailReason.INPUT)
        val browser=GeckoSession();val gate=ReviewDataGate(group,fixture){android.os.SystemClock.elapsedRealtime()}
        val epoch=gate.beginSession();gate.expect(row.postId)
        var surface:BackgroundViewport?=null;var opened=false;var loading=true
        val staged=DesktopThumbnails(20)
        val channel=CollectorChannel(browser,fixtureMode=fixture,onPageDisconnect={if(!loading)gate.stop("PORT_LOST")})
        fun live()=alive()&&gate.acceptsSession(epoch)
        fun stopped()=attempt.finish(when(gate.reason){
            "NAVIGATION","CONTEXT"->PhotoDetailReason.NAVIGATION;"LOAD_ERROR"->PhotoDetailReason.LOAD_ERROR
            "WORKER_ENGINE_CRASHED"->PhotoDetailReason.CRASH;"WORKER_ENGINE_KILLED"->PhotoDetailReason.KILLED
            "PORT_LOST"->PhotoDetailReason.PORT_LOST;else->PhotoDetailReason.STOPPED
        })
        browser.navigationDelegate=object:GeckoSession.NavigationDelegate {
            override fun onLoadRequest(s:GeckoSession,r:GeckoSession.NavigationDelegate.LoadRequest):GeckoResult<AllowOrDeny> =
                GeckoResult.fromValue(if(live()&&gate.request(r.uri,r.target==GeckoSession.NavigationDelegate.TARGET_WINDOW_NEW,r.hasUserGesture))AllowOrDeny.ALLOW else AllowOrDeny.DENY)
            override fun onLocationChange(s:GeckoSession,u:String?,p:MutableList<GeckoSession.PermissionDelegate.ContentPermission>,gesture:Boolean){if(gesture)gate.stop("NAVIGATION")else gate.location(u)}
            override fun onLoadError(s:GeckoSession,u:String?,e:org.mozilla.geckoview.WebRequestError):GeckoResult<String>?{gate.stop("LOAD_ERROR");return null}
        }
        browser.contentDelegate=object:GeckoSession.ContentDelegate {
            override fun onCrash(s:GeckoSession){gate.stop("WORKER_ENGINE_CRASHED")}
            override fun onKill(s:GeckoSession){gate.stop("WORKER_ENGINE_KILLED")}
        }
        try {
            channel.attach(GeckoHost.collectorExtension(context));if(!live())return stopped()
            DesktopSessionPreview.applyDesktop(browser)
            browser.open(GeckoHost.runtime(context));opened=true;surface=BackgroundViewport(browser)
            browser.setActive(true);browser.setFocused(true)
            val generation=channel.connectionGeneration
            if(!gate.request(target))return stopped()
            browser.loadUri(target)
            var ready=false;attempt.stage=2
            val readyStarted=android.os.SystemClock.elapsedRealtime()
            val until=readyStarted+16_000L
            while(live()&&android.os.SystemClock.elapsedRealtime()<until){
                if(gate.currentUrl!=null&&channel.isConnected&&channel.connectionGeneration>generation&&channel.connectedUrl==gate.currentUrl&&surface.renderedFrames>0){
                    val probe=channel.probe(1500)
                    if((probe?.passwordInputs?:0)>0)return attempt.finish(PhotoDetailReason.LOGIN)
                    if(probe?.readyState in setOf("interactive","complete")){ready=true;break}
                }
                delay(100)
            }
            attempt.readyMs=(android.os.SystemClock.elapsedRealtime()-readyStarted).toInt();attempt.frames=surface.renderedFrames
            if(!live())return stopped()
            if(!ready)return attempt.finish(when {
                gate.currentUrl==null->PhotoDetailReason.LOCATION_TIMEOUT
                !channel.isConnected||channel.connectionGeneration<=generation||channel.connectedUrl!=gate.currentUrl->PhotoDetailReason.PORT_TIMEOUT
                surface.renderedFrames==0->PhotoDetailReason.FRAME_TIMEOUT
                else->PhotoDetailReason.DOM_TIMEOUT
            })
            loading=false;val current=gate.currentUrl?:return attempt.finish(PhotoDetailReason.LOCATION_TIMEOUT);val boundGeneration=channel.connectionGeneration
            fun bound()=live()&&gate.currentUrl==current&&channel.isConnected&&channel.connectionGeneration==boundGeneration&&channel.connectedUrl==current
            // DOM interactive is not feed hydration. Retry only on this same
            // document/port; never turn a missing root or lazy photo into foreign proof.
            var reason=PhotoDetailReason.OWN_POST_MISSING
            for(readAttempt in 0..3){
                attempt.stage=3;delay(if(readAttempt==0)400 else 600)
                if(!bound())return stopped()
                attempt.readAttempts++
                val detail=channel.recoverPost(row,current,group)
                if(!bound())return stopped()
                if(detail==null)return attempt.finish(when(channel.reviewFailureReason){
                    "REPLY_TIMEOUT"->PhotoDetailReason.REPLY_TIMEOUT;"READER_ERROR"->PhotoDetailReason.READER_ERROR
                    "CONTEXT"->PhotoDetailReason.READER_CONTEXT;else->PhotoDetailReason.REPLY_INVALID
                })
                attempt.boundCards=maxOf(attempt.boundCards,detail.evidence["boundCards"]?:0)
                attempt.readerStage=maxOf(attempt.readerStage,detail.evidence["readerStage"]?:0)
                if(!detail.safe)return attempt.finish(when{
                    detail.reason=="ERROR"->PhotoDetailReason.READER_ERROR
                    channel.reviewPageVisible==0->PhotoDetailReason.READER_HIDDEN
                    channel.reviewPageFocused==0->PhotoDetailReason.READER_UNFOCUSED
                    else->PhotoDetailReason.READER_CONTEXT
                })
                val detailRow=detail.row?:return attempt.finish(PhotoDetailReason.ROW_MISMATCH)
                if(detailRow.postId!=row.postId||detailRow.permalink!=row.permalink)return attempt.finish(PhotoDetailReason.ROW_MISMATCH)
                if(!detail.bound){reason=PhotoDetailReason.OWN_POST_MISSING;continue}
                if(detail.textRead&&OfferQuality.confirmedSale(detailRow)&&
                    BackgroundPosterOcr.merge(row,detailRow).let{OfferQuality.confirmedSale(it)}){
                    val previous=recovered[row.postId]
                    if(previous==null||previous.ownText==null&&detail.ownText!=null)recovered[row.postId]=detail
                }
                if(images.rows(row.postId).isNotEmpty()){
                    if(detail.textRead)break
                    continue
                }
                attempt.stage=4;attempt.imageAttempts++
                val accepted=channel.reviewBackgroundImages(row,current,surface,staged,group,::bound)
                currentCoroutineContext().ensureActive()
                attempt.images=maxOf(attempt.images,channel.reviewImageDetails["documentImg"]?:0)
                attempt.imageRejected=maxOf(attempt.imageRejected,channel.reviewImageDetails["ownerRejected"]?:0)
                if(!bound())return stopped()
                reason=PhotoDetailReason.image(channel.reviewImageOutcome)
                if(!accepted||reason in setOf(PhotoDetailReason.IMAGE_CONTEXT,PhotoDetailReason.IMAGE_PROTOCOL))return attempt.finish(reason)
                if(reason==PhotoDetailReason.CAPTURED){
                    attempt.stage=5
                    if(staged.rows(row.postId).size!=1)return attempt.finish(PhotoDetailReason.IMAGE_PROTOCOL)
                    if(!images.replacePostFrom(row.postId,staged))return attempt.finish(PhotoDetailReason.COPY_FAILED)
                    captured.add(row.postId)
                    return attempt.finish(PhotoDetailReason.CAPTURED)
                }
                // A missing root/media source at interactive can hydrate shortly.
                // Occlusion/ambiguous ownership are final; retries cannot make them proof.
                if(reason !in setOf(PhotoDetailReason.OWN_POST_MISSING,PhotoDetailReason.NO_IMAGE,PhotoDetailReason.UNLOADED,PhotoDetailReason.NO_MEDIA_DATA,PhotoDetailReason.NO_RENDITION,PhotoDetailReason.NO_ACK))break
            }
            return attempt.finish(reason)
        }finally {
            attempt.frames=surface?.renderedFrames?:attempt.frames
            gate.endSession(epoch);gate.stop("CLOSED");loading=true
            runCatching{channel.close()};runCatching{surface?.close()};staged.clear()
            browser.navigationDelegate=null;browser.contentDelegate=null
            if(opened){runCatching{browser.setFocused(false);browser.setActive(false);browser.stop()};runCatching{browser.close()}}
        }
    }
}
