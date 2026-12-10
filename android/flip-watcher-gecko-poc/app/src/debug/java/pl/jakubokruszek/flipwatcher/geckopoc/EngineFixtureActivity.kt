package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.Activity
import android.os.Bundle
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView

/** Private loopback-only browser Activity for native lifecycle acceptance. */
class EngineFixtureActivity:Activity(){
    private var session:GeckoSession?=null
    override fun onCreate(state:Bundle?){
        super.onCreate(state)
        val prefs=WatcherAutomation.preferences(this)
        val nonce=checkNotNull(intent.getStringExtra(RemoteEngineFixture.NONCE))
        require(java.util.UUID.fromString(nonce).toString()==nonce&&prefs.getString(RemoteEngineFixture.NONCE,null)==nonce)
        val target=checkNotNull(intent.getStringExtra("fixture_url"));val uri=java.net.URI(target)
        require(uri.scheme=="http"&&uri.host=="127.0.0.1"&&uri.path=="/browser-proof/"&&uri.rawQuery==null&&uri.rawFragment==null)
        val view=GeckoView(this);setContentView(view)
        val browser=GeckoSession()
        browser.contentDelegate=object:GeckoSession.ContentDelegate{
            override fun onTitleChange(s:GeckoSession,title:String?){
                if(title=="RESTORED")prefs.edit().putInt("engine_fixture_browser_pid",android.os.Process.myPid()).commit()
            }
        }
        browser.open(GeckoHost.runtime(this));view.setSession(browser);session=browser
        browser.setActive(true);browser.setFocused(true);browser.loadUri(target)
    }
    override fun onDestroy(){session?.close();session=null;super.onDestroy()}
}
