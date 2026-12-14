package pl.jakubokruszek.flipwatcher.geckopoc

import org.junit.Assert.*
import org.junit.Test

class ScanRecoveryPolicyTest {
    @Test fun fortyOfFiftyRequiresRecoveryEvenWhenHeartbeatWasFreshAtDeath(){
        assertTrue(ScanRecoveryPolicy.needed(ScanState(phase="READING",total=50,done=40,heartbeat=Long.MAX_VALUE),true))
        assertTrue(ScanRecoveryPolicy.needed(ScanState(phase="RETRY",total=50,done=40),true))
        assertTrue(ScanRecoveryPolicy.needed(ScanState(phase="PARTIAL",total=50,done=40),true))
        assertFalse(ScanRecoveryPolicy.needed(ScanState(phase="PARTIAL",total=50,done=50),true))
    }
    @Test fun previousCompletedCycleCannotCancelANewerLeaseBeforeTheNextBegin(){
        assertTrue(ScanRecoveryPolicy.needed(ScanState(phase="DONE",total=50,done=50,changed=10),true,20))
        assertFalse(ScanRecoveryPolicy.needed(ScanState(phase="DONE",total=50,done=50,changed=30),true,20))
        assertFalse(ScanRecoveryPolicy.needed(ScanState(phase="STOPPED",changed=10),true,20))
    }
    @Test fun recoveryNeverRestartsUserStopOrAuthChallenges(){
        for(phase in listOf("DONE","STOPPED","UPLOAD_DONE","WAITING_UI"))assertFalse(phase,ScanRecoveryPolicy.needed(ScanState(phase=phase),true))
        for(reason in listOf("USER_STOPPED","LOGIN_REQUIRED","CAPTCHA","CHECKPOINT","PAIRING_REQUIRED","UPLOAD_HTTP_401","UPLOAD_HTTP_403"))assertFalse(reason,ScanRecoveryPolicy.needed(ScanState(phase="ERROR",reason=reason,total=50,done=40),true))
        assertFalse(ScanRecoveryPolicy.needed(ScanState(phase="READING",total=50,done=40),false))
    }
}
