package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.work.Data
import androidx.work.ListenableWorker
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout

/** Private loopback-only native acceptance seam. No account data or external target. */
internal object RemoteEngineFixture {
    const val NONCE="engine_fixture_nonce"
    suspend fun run(context:Context,input:Data):ListenableWorker.Result? {
        val nonce=input.getString(NONCE)?:return null
        val prefs=WatcherAutomation.preferences(context)
        require(java.util.UUID.fromString(nonce).toString()==nonce&&prefs.getString(NONCE,null)==nonce)
        val target=checkNotNull(input.getString("fixture_url"));val uri=java.net.URI(target)
        require(uri.scheme=="http"&&uri.host=="127.0.0.1"&&uri.path=="/groups/$FIXTURE_GROUP_ID/"&&uri.rawQuery==null&&uri.rawFragment==null)
        val output=Data.Builder().putInt("pid",android.os.Process.myPid())
        suspend fun capture(stage:Int):SavedResult {
            prefs.edit().putInt("engine_fixture_stage",stage).commit()
            withTimeout(90000){while(prefs.getInt("engine_fixture_go",0)<stage){check(prefs.getString(NONCE,null)==nonce);delay(50)}}
            return BackgroundWatcherScan(context).runFixture(target){prefs.getString(NONCE,null)==nonce}
        }
        val first=capture(1)
        prefs.edit().putInt("engine_fixture_first_photos",first.photos.size).putInt("engine_fixture_stage",2).commit()
        val second=capture(2)
        return ListenableWorker.Result.success(output
            .putInt("firstFrames",first.captureStats["groupRenderedFrames"]?:0)
            .putInt("secondFrames",second.captureStats["groupRenderedFrames"]?:0)
            .putInt("firstPhotos",first.photos.size).putInt("secondPhotos",second.photos.size)
            .putInt("paused",second.captureStats["renderRuntimePaused"]?:-1).build())
    }
}
