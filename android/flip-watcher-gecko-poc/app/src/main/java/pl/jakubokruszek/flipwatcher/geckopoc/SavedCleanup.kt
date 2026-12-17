package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import java.time.LocalDate
import java.time.ZoneId

/** Selected date means its start in the phone timezone; records on that day are kept. */
object SavedCleanup {
    internal var fixtureRemote:((Context,String,Long,WatcherUpload.CleanupPlan?)->WatcherUpload.CleanupPlan?)?=null
    private fun remote(context:Context,source:String,before:Long,expected:WatcherUpload.CleanupPlan?=null):WatcherUpload.CleanupPlan? {
        if(WatcherUpload.nativeFixtureMode||GeckoHost.fixtureRuntimeAllowed)return fixtureRemote?.invoke(context,source,before,expected)
        return WatcherUpload.cleanup(checkNotNull(WatcherLink.load(context)){"PAIRING_REQUIRED"},source,before,expected)
    }
    fun cutoff(day:LocalDate,zone:ZoneId=ZoneId.systemDefault()):Long {
        val value=day.atStartOfDay(zone).toInstant().toEpochMilli()
        require(value>0&&value<=System.currentTimeMillis())
        return value
    }
    data class Preview(val queue:WatcherOutbox.CleanupPreview,val archiveAt:Long?,val archiveRows:Int,val server:WatcherUpload.CleanupPlan?=null,val includeUnknown:Boolean=false)
    fun preview(context:Context,group:String,before:Long,includeServer:Boolean=true,includeUnknown:Boolean=false):Preview {
        val archive=ResultArchive(context,group).load()
        val rows=if(archive!=null&&archive.savedAt<before)archive.rows.size else 0
        val server=if(includeServer)remote(context,group,before)else null
        return WatcherOutbox(context).use{Preview(it.cleanupPreview(group,before,includeUnknown),archive?.savedAt,rows,server,includeUnknown)}
    }
    /** Caller owns WatcherAutomation.lock and blocks manual writes while applying. */
    fun apply(context:Context,group:String,before:Long,expected:Preview):Preview {
        check(preview(context,group,before,includeServer=false,includeUnknown=expected.includeUnknown)==expected.copy(server=null)){"CLEANUP_CHANGED"}
        // Server acknowledgement precedes local erasure. Offline/failure keeps
        // local records available for retry instead of reporting a false success.
        expected.server?.let{check(remote(context,group,before,it)?.applied==true){"SERVER_CLEANUP_NOT_ACKNOWLEDGED"}}
        WatcherOutbox(context).use{it.cleanup(group,before,expected.queue,expected.includeUnknown)}
        if(expected.archiveRows>0)ResultArchive(context,group).delete()
        return expected
    }
    /** Already acknowledged server events never repeat local writes. Caller owns the scan lock. */
    fun applyServerEvents(context:Context,events:List<WatcherUpload.CleanupEvent>){
        val prefs=WatcherAutomation.preferences(context)
        for(event in events){
            if(event.id<=prefs.getLong("last_cleanup_event",0))continue
            WatcherOutbox(context).use{queue->
                val sources=event.source?.let{listOf(it)}?:queue.historySources()
                for(source in sources)queue.cleanup(source,event.before,queue.cleanupPreview(source,event.before,event.includeUnknown),event.includeUnknown)
            }
            for(group in (WatcherGroups.configured+WatcherSources.active).distinctBy{it.key}.filter{it.type=="GROUP"&&(event.source==null||it.key==event.source)}){
                val archive=ResultArchive(context,group.id)
                if((archive.load()?.savedAt?:Long.MAX_VALUE)<event.before)archive.delete()
            }
            check(prefs.edit().putLong("last_cleanup_event",event.id).commit())
        }
    }
}
