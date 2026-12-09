package pl.jakubokruszek.flipwatcher.geckopoc

/** Keep bounded reader evidence when a failed source has no business result. */
internal class GroupReadFailure(code:String,val stats:Map<String,Int>,cause:Exception?=null):IllegalStateException(code,cause) {
    companion object {
        private val keys=setOf("noticeDetected","noticeClosed","noticeReason","noticeModals","noticeVisible","noticeNameSource",
            "verified","desktop","pageFocused","pageVisible","viewportReady","viewportProbeCode","scrollSteps","scrollMoves")
        fun fromOutcome(code:String,reply:DesktopReply?,frames:Int,resets:Int):GroupReadFailure {
            require(code.matches(Regex("[A-Z0-9_]{1,60}")))
            // No rows, post text, URLs, exception details or account data.
            val stats=reply?.stats.orEmpty().filter { (key,value)->key in keys&&value in 0..10000 }
            return GroupReadFailure(code,stats+mapOf("groupRenderedFrames" to frames.coerceIn(0,100_000_000),"groupSurfaceResets" to resets.coerceIn(0,100)))
        }
    }
}
