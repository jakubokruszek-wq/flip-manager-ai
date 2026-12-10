package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import java.util.Collections
import java.util.IdentityHashMap

/**
 * A Gecko runtime that has owned an Activity is globally paused when that Activity
 * stops. Retire only that idle child process through Gecko's shutdown callback.
 * WorkManager, dashboard, queue, login and the original profile remain intact.
 * A subsequent job opens the same profile in an engine with no Activity lifecycle.
 */
internal object WatcherEngineLifecycle {
    private val handler=Handler(Looper.getMainLooper())
    private val activities=Collections.newSetFromMap(IdentityHashMap<Activity,Boolean>())
    @Volatile var retiring=false;private set
    private var work=0
    @Volatile private var usedWindow=false
    val scanReady:Boolean get()=!usedWindow&&!retiring
    private var diagnosticPending=false
    private lateinit var application:Application
    @Synchronized fun beginDiagnosticWork():Boolean {if(retiring)return false;work++;return true}
    fun diagnosticRequested(){diagnosticPending=true}
    fun diagnosticFinished(){handler.post{diagnosticPending=false;activities.filterIsInstance<RenderComparisonActivity>().forEach{it.finish()}}}
    @Synchronized fun beginWork():Boolean {
        if(retiring||usedWindow)return false
        work++;return true
    }
    @Synchronized fun endWork(){check(work>0);work--;handler.post{retireIfIdle()}}
    fun install(app:Application){
        if(!WatcherProcess.scanner)return
        application=app
        app.registerActivityLifecycleCallbacks(object:Application.ActivityLifecycleCallbacks{
            override fun onActivityCreated(activity:Activity,state:Bundle?){usedWindow=true;activities.add(activity)}
            override fun onActivityStopped(activity:Activity){
                // No stopped browser Activity can resume a retired Gecko runtime.
                if(!activity.isChangingConfigurations&&!(activity is RenderComparisonActivity&&diagnosticPending))activity.finish()
            }
            override fun onActivityDestroyed(activity:Activity){activities.remove(activity);handler.postDelayed({retireIfIdle()},1500)}
            override fun onActivityStarted(activity:Activity){}
            override fun onActivityResumed(activity:Activity){}
            override fun onActivityPaused(activity:Activity){}
            override fun onActivitySaveInstanceState(activity:Activity,state:Bundle){}
        })
    }
    private fun fixtureStage(stage:Int){
        val prefs=WatcherAutomation.preferences(application)
        if(prefs.getString(RemoteEngineFixture.NONCE,null)!=null)prefs.edit().putInt("engine_fixture_shutdown_stage",stage).putInt("engine_fixture_active_work",work).putInt("engine_fixture_windows",activities.size).commit()
    }
    @Synchronized private fun retireIfIdle(){
        fixtureStage(0)
        if(!usedWindow||activities.isNotEmpty()||work!=0||retiring)return
        retiring=true
        fixtureStage(1)
        // FIFO archive barrier prevents shutdown from losing a queued save.
        ResultArchiveJobs.flush {
            fixtureStage(2)
            GeckoHost.shutdown {
                fixtureStage(3)
                // Queue a future kick in the surviving dashboard before exiting ONLY
                // this managed engine process, after Gecko released its profile lock.
                runCatching{
                    val prefs=WatcherAutomation.preferences(application)
                    if(prefs.getString(RemoteEngineFixture.NONCE,null)!=null)prefs.edit().putInt("engine_fixture_closed_pid",android.os.Process.myPid()).commit()
                    WatcherAutomation.onBackground(application)
                }
                android.os.Process.killProcess(android.os.Process.myPid())
            }
        }
    }
}
