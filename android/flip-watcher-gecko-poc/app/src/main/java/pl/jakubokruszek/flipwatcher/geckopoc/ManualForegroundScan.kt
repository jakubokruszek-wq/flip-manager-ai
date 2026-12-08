package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context

/** A user-visible manual scan; scheduled scans never acquire this window grant. */
internal object ManualForegroundScan {
    const val KEY="manual_foreground_request"
    const val WINDOW="manual_foreground_window"
    @Volatile private var owner:Any?=null
    @Volatile private var request:String?=null
    @Volatile var epoch=0L;private set
    fun current(context:Context):String? {
        val prefs=WatcherAutomation.preferences(context)
        return prefs.getString(KEY,null)?.takeIf{it==prefs.getString("requested_scan",null)}
    }
    fun prepare(context:Context,restart:Boolean=false) {
        check(WatcherAutomation.enabled(context)){"AUTOMATION_DISABLED"}
        if(restart)ScanUserControl.stop(context)
        val prefs=WatcherAutomation.preferences(context)
        if(prefs.getString("requested_scan",null)==null)WatcherAutomation.requestScan(context)
        val token=checkNotNull(prefs.getString("requested_scan",null))
        val edit=prefs.edit().putString(KEY,token).remove(ManualScanHandoff.KEY)
        if(prefs.getString(KEY,null)!=token)edit.putString(WINDOW,AutomationPolicy.current(java.time.Instant.now(),java.time.ZoneId.systemDefault(),WatcherAutomation.schedule(context)).key)
        check(edit.commit())
    }
    fun enter(window:Any,context:Context) {
        owner=window;request=current(context);epoch++
    }
    fun leave(window:Any) {
        if(owner===window){request=null;owner=null;epoch++}
    }
    fun ready(token:String,expectedEpoch:Long)=request==token&&owner!=null&&epoch==expectedEpoch&&RenderComparisonVisibility.startedActivityCount==1
}
