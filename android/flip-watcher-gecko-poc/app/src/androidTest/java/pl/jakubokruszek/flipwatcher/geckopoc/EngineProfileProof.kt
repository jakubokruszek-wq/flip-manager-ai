package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import kotlinx.coroutines.*
import org.mozilla.geckoview.GeckoSession

/** Synthetic localStorage on a loopback origin, never browser cookies or account storage. */
internal object EngineProfileProof {
    fun seed(context:Context)=runBlocking{withTimeout(60000){withContext(Dispatchers.Main){
        val nonce=java.util.UUID.randomUUID().toString()
        val server=LoopbackFixtureServer(pages=mapOf("/seed/" to "engine-seed")){
            "<!doctype html><script>localStorage.setItem('engine-proof','$nonce');document.title='SAVED';</script>"
        }
        val session=GeckoSession();var saved=false
        val runtime=GeckoHost.runtime(context)
        session.contentDelegate=object:GeckoSession.ContentDelegate{
            override fun onTitleChange(s:GeckoSession,title:String?){if(title=="SAVED")saved=true}
        }
        try{
            session.open(runtime);session.setActive(true);session.loadUri("http://127.0.0.1:${server.port}/seed/")
            while(!saved)delay(50)
            check(context.getSharedPreferences("engine-profile-proof-v1",Context.MODE_PRIVATE).edit().putString("nonce",nonce).putInt("port",server.port).commit())
            delay(700);session.close()
            val shutdown=CompletableDeferred<Unit>()
            runtime.delegate=object:org.mozilla.geckoview.GeckoRuntime.Delegate{
                override fun onShutdown(r:org.mozilla.geckoview.GeckoRuntime){shutdown.complete(Unit)}
            }
            runtime.shutdown();shutdown.await()
        }finally{server.close()}
    }}}
}
