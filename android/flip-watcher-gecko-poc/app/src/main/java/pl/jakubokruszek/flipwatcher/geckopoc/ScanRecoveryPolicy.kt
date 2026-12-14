package pl.jakubokruszek.flipwatcher.geckopoc

/** An OS process death cannot run coroutine finally; retain an independent alarm. */
internal object ScanRecoveryPolicy {
    const val LEASE_MS=12*60_000L
    fun needed(state:ScanState,enabled:Boolean,leaseStarted:Long=0):Boolean {
        if(!enabled||state.phase in setOf("STOPPED","WAITING_UI"))return false
        if(state.reason in setOf("USER_STOPPED","AUTOMATION_DISABLED","WAITING_FOR_BACKGROUND","PAIRING_REQUIRED","WATCHER_PAIRING_REQUIRED","UPLOAD_HTTP_401","UPLOAD_HTTP_403","LOGIN_REQUIRED","CAPTCHA","CHECKPOINT"))return false
        // A previous cycle's DONE must not suppress a new service killed before begin().
        if(state.changed<leaseStarted)return true
        return state.phase !in setOf("DONE","UPLOAD_DONE")&&(state.total<=0||state.done<state.total)
    }
}
