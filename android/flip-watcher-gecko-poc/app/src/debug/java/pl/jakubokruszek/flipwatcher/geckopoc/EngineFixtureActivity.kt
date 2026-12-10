package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.Activity
import android.os.Bundle
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView

/** Private loopback-only browser Activity for native lifecycle acceptance. */
class EngineFixtureActivity:Activity(){
    private var session:GeckoSession?=null
    private var browserView:GeckoView?=null
    override fun onCreate(state:Bundle?){
        super.onCreate(state)
        val prefs=WatcherAutomation.preferences(this)
        val nonce=checkNotNull(intent.getStringExtra(RemoteEngineFixture.NONCE))
        require(java.util.UUID.fromString(nonce).toString()==nonce&&prefs.getString(RemoteEngineFixture.NONCE,null)==nonce)
        val target=checkNotNull(intent.getStringExtra("fixture_url"));val uri=java.net.URI(target)
        require(uri.scheme=="http"&&uri.host=="127.0.0.1"&&uri.path=="/browser-proof/"&&uri.rawQuery==null&&uri.rawFragment==null)
        prefs.edit().putInt("engine_fixture_browser_created_pid",android.os.Process.myPid()).commit()
        val view=GeckoView(this);browserView=view;setContentView(view)
        val browser=GeckoSession()
        browser.contentDelegate=object:GeckoSession.ContentDelegate{
            override fun onTitleChange(s:GeckoSession,title:String?){
                prefs.edit().putInt("engine_fixture_browser_title",if(title=="RESTORED")1 else if(title=="MISSING")2 else 0).commit()
                if(title=="RESTORED")prefs.edit().putInt("engine_fixture_browser_pid",android.os.Process.myPid()).commit()
            }
        }
        browser.open(GeckoHost.runtime(this));view.setSession(browser);session=browser
        browser.setActive(true);browser.setFocused(true);browser.loadUri(target)
    }
    override fun onDestroy(){
        // Match production browser cleanup: detach delegates and the view before
        // closing so native port teardown cannot reenter an obsolete Activity.
        session?.let{it.contentDelegate=null;runCatching{browserView?.releaseSession()};runCatching{it.setFocused(false);it.setActive(false)};runCatching{it.close()}}
        session=null;browserView=null;super.onDestroy()
    }
}
