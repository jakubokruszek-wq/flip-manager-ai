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

/** One fresh document per exact saved group permalink. Feed text and facts stay untouched. */
internal class BackgroundMissingPhotoScan(private val context:Context) {
    suspend fun run(group:String,rows:List<DesktopRow>,images:DesktopThumbnails,sourceDeadline:Long,
                    alive:()->Boolean,progress:(String)->Unit={}):Map<String,Int> = withContext(Dispatchers.Main){
        BackgroundMissingPhotoPolicy.run(rows,group,{images.rows(it).isNotEmpty()},sourceDeadline,alive,
            {android.os.SystemClock.elapsedRealtime()}){row->
            progress("READING")
            capture(group,row,row.permalink,images,false,alive)
        }
    }
    internal suspend fun captureFixture(group:String,row:DesktopRow,target:String,images:DesktopThumbnails,alive:()->Boolean)=
        withContext(Dispatchers.Main){require(java.net.URI(target).host=="127.0.0.1");capture(group,row,target,images,true,alive)}

    private suspend fun capture(group:String,row:DesktopRow,target:String,images:DesktopThumbnails,fixture:Boolean,alive:()->Boolean):Boolean {
        if(!alive()||!ReviewDataGate.matches(target,group,row.postId,fixture))return false
        val browser=GeckoSession();val gate=ReviewDataGate(group,fixture){android.os.SystemClock.elapsedRealtime()}
        val epoch=gate.beginSession();gate.expect(row.postId)
        var surface:BackgroundViewport?=null;var opened=false;var loading=true
        val staged=DesktopThumbnails(20)
        val channel=CollectorChannel(browser,fixtureMode=fixture,onPageDisconnect={if(!loading)gate.stop("PORT_LOST")})
        fun live()=alive()&&gate.acceptsSession(epoch)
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
            channel.attach(GeckoHost.collectorExtension(context));if(!live())return false
            DesktopSessionPreview.applyDesktop(browser)
            browser.open(GeckoHost.runtime(context));opened=true;surface=BackgroundViewport(browser)
            browser.setActive(true);browser.setFocused(true)
            val generation=channel.connectionGeneration
            if(!gate.request(target))return false
            browser.loadUri(target)
            var ready=false
            val until=android.os.SystemClock.elapsedRealtime()+7000
            while(live()&&android.os.SystemClock.elapsedRealtime()<until){
                if(gate.currentUrl!=null&&channel.isConnected&&channel.connectionGeneration>generation&&channel.connectedUrl==gate.currentUrl&&surface.renderedFrames>0){
                    val probe=channel.probe(750)
                    if((probe?.passwordInputs?:0)>0)return false
                    if(probe?.readyState in setOf("interactive","complete")){ready=true;break}
                }
                delay(100)
            }
            if(!ready||!live())return false
            loading=false;val current=gate.currentUrl?:return false;val boundGeneration=channel.connectionGeneration
            fun bound()=live()&&gate.currentUrl==current&&channel.isConnected&&channel.connectionGeneration==boundGeneration&&channel.connectedUrl==current
            delay(200)
            if(!bound())return false
            val detail=channel.reviewPost(row,current,true,group)?:return false
            // A successful document probe is insufficient: the reader must bind the own root post.
            val detailRow=detail.row?:return false
            if(!bound()||!detail.safe||!detail.bound||detailRow.postId!=row.postId||detailRow.permalink!=row.permalink)return false
            val accepted=channel.reviewBackgroundImages(row,current,surface,staged,group,::bound)
            currentCoroutineContext().ensureActive()
            if(!accepted||!bound()||channel.reviewImageOutcome!="CAPTURED"||staged.rows(row.postId).size!=1)return false
            return images.replacePostFrom(row.postId,staged)
        }finally {
            gate.endSession(epoch);gate.stop("CLOSED");loading=true
            runCatching{channel.close()};runCatching{surface?.close()};staged.clear()
            browser.navigationDelegate=null;browser.contentDelegate=null
            if(opened){runCatching{browser.setFocused(false);browser.setActive(false);browser.stop()};runCatching{browser.close()}}
        }
    }
}
