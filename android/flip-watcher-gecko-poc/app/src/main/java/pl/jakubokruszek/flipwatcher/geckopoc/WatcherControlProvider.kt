package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.Process
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout

/** Private same-UID IPC. Pairing secrets and session material never enter reports or logs. */
class WatcherControlProvider:ContentProvider() {
    override fun onCreate()=true
    override fun call(method:String,arg:String?,extras:Bundle?):Bundle {
        check(Binder.getCallingUid()==Process.myUid()){"WATCHER_CONTROL_DENIED"}
        val c=checkNotNull(context);val args=extras?:Bundle()
        return when(method) {
            "window"->Bundle().apply{putBoolean("visible",false);putBoolean("ready",true)}
            "preferences"->{val name=checkedName(args);val values=c.getSharedPreferences(name,Context.MODE_PRIVATE).all;val key=args.getString("key");bundle(if(key==null)values else values.filterKeys{it==key})}
            "edit"->{val name=checkedName(args);val guard=if(name=="watcher-scan-status-v1")WatcherScanStatus.guard else preferenceGuard
                synchronized(guard){
                    val prefs=c.getSharedPreferences(name,Context.MODE_PRIVATE)
                    val stale=args.getBoolean("cas")&&prefs.getString("state",null)!=args.getString("expected")
                    Bundle().apply{putBoolean("ok",if(stale)false else {
                        val values=args.getBundle("values")?:Bundle();val removed=args.getStringArrayList("removed")?:arrayListOf()
                        require(values.size()+removed.size<=256)
                        val edit=prefs.edit();if(args.getBoolean("clear"))edit.clear()
                        for(key in removed){require(key.length<=200);edit.remove(key)}
                        for(key in values.keySet()){
                            require(key.length<=200)
                            when(val value=values.get(key)) {
                                is String->{require(value.length<=512*1024);edit.putString(key,value)}
                                is Boolean->edit.putBoolean(key,value)
                                is Int->edit.putInt(key,value)
                                is Long->edit.putLong(key,value)
                                is Float->edit.putFloat(key,value)
                                is ArrayList<*>->{require(value.size<=256&&value.all{it is String});edit.putStringSet(key,value.map{it as String}.toSet())}
                                else->error("WATCHER_CONTROL_TYPE")
                            }
                        }
                        edit.commit()
                    })}
                }
            }
            "comparison"->{
                RenderComparisonWorker.enqueue(c,checkNotNull(args.getString("run")),WatcherGroup(checkNotNull(args.getString("group")),checkNotNull(args.getString("name"))),args.getInt("width"),args.getInt("height"),args.getBoolean("runtimeLease"),args.getBoolean("foreground"),args.getBoolean("frameSignal"))
                Bundle().apply{putBoolean("ok",true)}
            }
            "work"->{when(args.getString("action")){
                "enable"->WatcherAutomation.configure(c,true)
                "disable"->WatcherAutomation.configure(c,false)
                "retry"->WatcherAutomation.retry(c)
                "resume"->WatcherAutomation.resume(c)
                "cancelUnique"->androidx.work.WorkManager.getInstance(c).cancelUniqueWork(checkNotNull(args.getString("name")))
                "cancelTag"->androidx.work.WorkManager.getInstance(c).cancelAllWorkByTag(checkNotNull(args.getString("name")))
                "reschedule"->{androidx.work.WorkManager.getInstance(c).cancelAllWorkByTag("watcher-window-v2");if(WatcherAutomation.enabled(c))WatcherAutomation.scheduleNext(c)}
                "schedule"->WatcherAutomation.scheduleNext(c)
                "alarmWatchdog"->WatcherScanSchedule.watchdog(c,checkNotNull(args.getString("owner")))
                "cancelAlarmWatchdog"->WatcherScanSchedule.cancelWatchdog(c,checkNotNull(args.getString("owner")))
                "alarmRetry"->WatcherScanSchedule.retry(c,args.getLong("delay",60_000L))
                "continue"->WatcherAutomation.continuation(c)
                "recover"->WatcherAutomation.recoverInterrupted(c)
                "kick"->WatcherAutomation.onBackground(c)
                else->error("WATCHER_CONTROL_ACTION")
            };Bundle().apply{putBoolean("ok",true)}}
            else->error("WATCHER_CONTROL_METHOD")
        }
    }
    private fun checkedName(args:Bundle)=checkNotNull(args.getString("name")).also{require(WatcherPreferences.isAllowed(it))}
    private fun bundle(values:Map<String,*>):Bundle=Bundle().apply{for((k,v)in values)when(v){
        is String->putString(k,v);is Boolean->putBoolean(k,v);is Int->putInt(k,v);is Long->putLong(k,v);is Float->putFloat(k,v)
        is Set<*>->putStringArrayList(k,ArrayList(v.filterIsInstance<String>()))
    }}
    override fun query(uri:Uri,projection:Array<out String>?,selection:String?,selectionArgs:Array<out String>?,sortOrder:String?):Cursor?=null
    override fun getType(uri:Uri):String?=null
    override fun insert(uri:Uri,values:ContentValues?):Uri?=throw UnsupportedOperationException()
    override fun delete(uri:Uri,selection:String?,selectionArgs:Array<out String>?):Int=throw UnsupportedOperationException()
    override fun update(uri:Uri,values:ContentValues?,selection:String?,selectionArgs:Array<out String>?):Int=throw UnsupportedOperationException()
    companion object{private val preferenceGuard=Any()}
}
