package pl.jakubokruszek.flipwatcher.geckopoc

import org.junit.Assert.*
import org.junit.Test

class GroupReadFailureTest {
    @Test fun failedReadRetainsOnlyBoundedNumericEvidence(){
        val reply=DesktopReply("STOP","NOTICE_BLOCKED",emptyList(),mapOf("noticeReason" to 4,"noticeVisible" to 1,"accountId" to 123,"noticeClosed" to -1),mapOf("post" to "private text"))
        val error=GroupReadFailure.fromOutcome("SCAN_NOTICE_BLOCKED",reply,17,1)
        assertEquals(mapOf("noticeReason" to 4,"noticeVisible" to 1,"groupRenderedFrames" to 17,"groupSurfaceResets" to 1),error.stats)
        assertEquals("SCAN_NOTICE_BLOCKED",error.message)
        assertFalse(error.toString().contains("private"))
    }
    @Test fun absentProtocolReplyStillRetainsOwnFrameEvidence(){
        val error=GroupReadFailure.fromOutcome("SCAN_PROTOCOL",null,8,0)
        assertEquals(8,error.stats["groupRenderedFrames"])
        assertEquals(2,error.stats.size)
    }
}
