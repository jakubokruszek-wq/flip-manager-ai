package pl.jakubokruszek.flipwatcher.geckopoc
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
class ProfileReadFailureTest {
    private fun reply()=JSONObject().put("rows",JSONArray()).put("postTexts",JSONArray()).put("stats",JSONObject().put("profileIdReason",4).put("profileIdWaitMs",5000).put("rawText","private must not escape"))
    @Test fun diagnosticsKeepOnlyBoundedNumericIdentityFlags(){val e=ProfileReadFailure.fromReply("PROFILE_IDENTITY_NOT_CONFIRMED",reply());assertEquals(mapOf("profileIdReason" to 4,"profileIdWaitMs" to 5000),e.stats);assertFalse(e.toString().contains("private"));assertFalse(e.stats.toString().contains("private"))}
    @Test fun failedRepliesCannotSmuggleBusinessRowsOrStringDiagnostics(){assertTrue(runCatching{ProfileReadFailure.fromReply("PROFILE_IDENTITY_NOT_CONFIRMED",reply().put("rows",JSONArray().put(JSONObject().put("text","private"))))}.isFailure);val bad=reply();bad.getJSONObject("stats").put("profileIdReason","private");assertTrue(runCatching{ProfileReadFailure.fromReply("PROFILE_IDENTITY_NOT_CONFIRMED",bad)}.isFailure)}
}
