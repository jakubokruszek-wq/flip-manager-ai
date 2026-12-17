package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.work.*
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class EngineProcessInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private fun shell(command:String){
        val descriptor=androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(command)
        android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use{it.readBytes()}
    }
    @Test fun originalProfileSurvivesUpdateAndFramesContinueAcrossDashboardPauseAndResume()=runBlocking {
        val proof=context.getSharedPreferences("engine-profile-proof-v1",Context.MODE_PRIVATE)
        val original=checkNotNull(proof.getString("nonce",null)){"Upgrade profile seed is required"}
        val port=proof.getInt("port",0);check(port>0)
        val path="/groups/$FIXTURE_GROUP_ID/"
        LoopbackFixtureServer.fixturePreferredPort=port
        val server=LoopbackFixtureServer(pages=mapOf(path to "desktop-green-sale-posters","/browser-proof/" to "engine-browser")){name->
            if(name=="fixtures/engine-browser.html")return@LoopbackFixtureServer "<!doctype html><script>document.title=localStorage.getItem('engine-proof')==='$original'?'RESTORED':'MISSING';</script>"
            val page=context.assets.open(name).bufferedReader().use{it.readText()}
            // Fail closed: offers and their actual images exist only if the ORIGINAL
            // profile's loopback localStorage survived the in-place app update.
            page.replace("<head>","<head><script>if(localStorage.getItem('engine-proof')!='$original')location.replace('/profile-missing/');</script>")
        }
        LoopbackFixtureServer.fixturePreferredPort=0
        val prefs=WatcherAutomation.preferences(context);val nonce=java.util.UUID.randomUUID().toString()
        prefs.edit().putBoolean("enabled",false).putString(RemoteEngineFixture.NONCE,nonce).putInt("engine_fixture_go",0).putInt("engine_fixture_stage",0).commit()
        var id:java.util.UUID?=null
        suspend fun proofStage(label:String,ready:()->Boolean){
            try{withTimeout(45000){while(!ready())delay(100)}}catch(error:TimeoutCancellationException){
                throw AssertionError("$label: created=${prefs.getInt("engine_fixture_browser_created_pid",0)}, browser=${prefs.getInt("engine_fixture_browser_pid",0)}, title=${prefs.getInt("engine_fixture_browser_title",0)}, closed=${prefs.getInt("engine_fixture_closed_pid",0)}, shutdown=${prefs.getInt("engine_fixture_shutdown_stage",-1)}, work=${prefs.getInt("engine_fixture_active_work",-1)}, windows=${prefs.getInt("engine_fixture_windows",-1)}",error)
            }
        }
        suspend fun stage(n:Int)=withTimeout(180000){while(prefs.getInt("engine_fixture_stage",0)<n)delay(100)}
        try{
            ActivityScenario.launch(PocActivity::class.java).use{scenario->
                // The normal production dashboard, with fixture main-runtime bypass disabled.
                GeckoHost.fixtureRuntimeAllowed=false
                scenario.moveToState(Lifecycle.State.CREATED);delay(1500)
                val data=Data.Builder().putAll(WatcherProcess.workData(context)).putString(RemoteEngineFixture.NONCE,nonce).putString("fixture_url","http://127.0.0.1:$port$path").build()
                val work=WatcherProcess.request(context).setInputData(data).build();id=work.id
                val manager=WorkManager.getInstance(context);manager.enqueue(work).result.get()
                stage(1);prefs.edit().putInt("engine_fixture_go",1).commit();stage(2)
                assertTrue("Actual original-profile photos",prefs.getInt("engine_fixture_first_photos",0)>0)
                scenario.moveToState(Lifecycle.State.RESUMED);delay(1500)
                scenario.moveToState(Lifecycle.State.CREATED);delay(1500)
                shell("input keyevent KEYCODE_SLEEP")
                val power=context.getSystemService(android.os.PowerManager::class.java)
                withTimeout(10000){while(power.isInteractive)delay(100)}
                prefs.edit().putInt("engine_fixture_go",2).commit()
                val info=withTimeout(180000){var result=manager.getWorkInfoById(work.id).get();while(result==null||!result.state.isFinished){delay(100);result=manager.getWorkInfoById(work.id).get()};checkNotNull(result)}
                assertEquals(WorkInfo.State.SUCCEEDED,info.state)
                assertFalse("Actual photos must complete with the display asleep",power.isInteractive)
                shell("input keyevent KEYCODE_WAKEUP");shell("wm dismiss-keyguard")
                android.util.Log.i("WatcherEngineTest","Original profile and real photos passed hidden/resumed/asleep")
                val out=info.outputData
                assertNotEquals(android.os.Process.myPid(),out.getInt("pid",0))
                for(key in listOf("firstFrames","secondFrames","firstPhotos","secondPhotos"))assertTrue(key,out.getInt(key,0)>0)
                assertEquals("Dashboard lifecycle must not pause the engine",0,out.getInt("paused",-1))
                // Exercise the harder warm-browser path, with the same original
                // profile, then verify the next automatic reader is a cold child.
                scenario.moveToState(Lifecycle.State.RESUMED)
                context.startActivity(android.content.Intent(context,EngineFixtureActivity::class.java)
                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                    .putExtra(RemoteEngineFixture.NONCE,nonce).putExtra("fixture_url","http://127.0.0.1:$port/browser-proof/"))
                proofStage("Browser must restore original profile"){prefs.getInt("engine_fixture_browser_pid",0)!=0}
                android.util.Log.i("WatcherEngineTest","Warm browser restored original profile")
                assertEquals(out.getInt("pid",0),prefs.getInt("engine_fixture_browser_pid",0))
                context.startActivity(android.content.Intent(context,PocActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
                val activityManager=context.getSystemService(android.app.ActivityManager::class.java)
                proofStage("Stopped browser must exit the engine process"){
                    val processes=activityManager.runningAppProcesses
                    processes!=null&&processes.any{it.pid==android.os.Process.myPid()}&&processes.none{it.pid==out.getInt("pid",0)}
                }
                assertTrue("Archive barrier precedes engine exit",prefs.getInt("engine_fixture_shutdown_stage",0)>=2)
                android.util.Log.i("WatcherEngineTest","Android confirmed idle engine process exited")
                delay(1500)
                prefs.edit().putInt("engine_fixture_stage",0).putInt("engine_fixture_go",2).commit()
                val fresh=WatcherProcess.request(context).setInputData(data).build();id=fresh.id
                manager.enqueue(fresh).result.get()
                val renewed=withTimeout(360000){var result=manager.getWorkInfoById(fresh.id).get();while(result==null||!result.state.isFinished){delay(100);result=manager.getWorkInfoById(fresh.id).get()};checkNotNull(result)}
                assertEquals(WorkInfo.State.SUCCEEDED,renewed.state)
                assertNotEquals("Retired only the engine, dashboard is alive",out.getInt("pid",0),renewed.outputData.getInt("pid",0))
                for(key in listOf("firstFrames","secondFrames","firstPhotos","secondPhotos"))assertTrue("After browser shutdown: $key",renewed.outputData.getInt(key,0)>0)
                assertEquals(0,renewed.outputData.getInt("paused",-1))
            }
        }finally{
            shell("input keyevent KEYCODE_WAKEUP");shell("wm dismiss-keyguard")
            GeckoHost.fixtureRuntimeAllowed=true
            id?.let{WorkManager.getInstance(context).cancelWorkById(it).result.get()}
            prefs.edit().remove(RemoteEngineFixture.NONCE).remove("engine_fixture_go").remove("engine_fixture_stage").commit();server.close()
        }
    }
}
