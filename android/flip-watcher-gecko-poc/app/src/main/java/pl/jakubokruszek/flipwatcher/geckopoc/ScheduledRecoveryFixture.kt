package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout

/** Private loopback acceptance seam: prove an actual image before and after OS death. */
internal object ScheduledRecoveryFixture {
    suspend fun run(context:Context){
        val prefs=WatcherAutomation.preferences(context)
        check(prefs.getBoolean(WatcherScanSchedule.ACCEPTANCE,false))
        val nonce=checkNotNull(prefs.getString(RemoteEngineFixture.NONCE,null))
        require(java.util.UUID.fromString(nonce).toString()==nonce)
        val target=checkNotNull(prefs.getString("scheduled_fixture_url",null));val uri=java.net.URI(target)
        require(uri.scheme=="http"&&uri.host=="127.0.0.1"&&uri.path=="/groups/$FIXTURE_GROUP_ID/"&&uri.rawQuery==null&&uri.rawFragment==null)
        if(prefs.getBoolean("recovery_fixture_first_done",false))prefs.edit().putLong("recovery_fixture_resumed_at",System.currentTimeMillis()).commit()
        WatcherScanStatus.begin(context,nonce)
        if(!prefs.getBoolean("recovery_fixture_first_done",false)){
            val first=BackgroundWatcherScan(context).runFixture(target){prefs.getString(RemoteEngineFixture.NONCE,null)==nonce}
            check(first.photos.isNotEmpty()){"RECOVERY_FIXTURE_FIRST_PHOTO_MISSING"}
            check(prefs.edit().putBoolean("recovery_fixture_first_done",true).putInt("recovery_fixture_first_photos",first.photos.size)
                .putInt("recovery_fixture_first_pid",android.os.Process.myPid()).putInt("recovery_fixture_first_reads",prefs.getInt("recovery_fixture_first_reads",0)+1).commit())
        }
        WatcherScanStatus.update(context,nonce){it.copy(phase="LOADING",total=2,done=1,position=2)}
        prefs.edit().putInt("recovery_fixture_stage",2).commit()
        withTimeout(90000){while(prefs.getInt("engine_fixture_go",0)<2){check(prefs.getString(RemoteEngineFixture.NONCE,null)==nonce);delay(50)}}
        val second=BackgroundWatcherScan(context).runFixture(target){prefs.getString(RemoteEngineFixture.NONCE,null)==nonce}
        check(second.photos.isNotEmpty()){"RECOVERY_FIXTURE_SECOND_PHOTO_MISSING"}
        WatcherScanStatus.update(context,nonce){it.copy(total=2,done=2)}
        WatcherScanStatus.finish(context,nonce,"DONE")
        prefs.edit().putInt("recovery_fixture_second_pid",android.os.Process.myPid()).putInt("scheduled_fixture_photos",second.photos.size)
            .putInt("scheduled_fixture_frames",second.captureStats["groupRenderedFrames"]?:0).putBoolean("scheduled_fixture_done",true).commit()
    }
}
