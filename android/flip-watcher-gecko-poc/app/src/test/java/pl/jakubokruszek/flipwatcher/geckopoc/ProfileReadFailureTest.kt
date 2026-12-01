package pl.jakubokruszek.flipwatcher.geckopoc
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
class ProfileReadFailureTest {
    private fun reply()=JSONObject().put("rows",JSONArray()).put("postTexts",JSONArray()).put("stats",JSONObject().put("profileIdReason",4).put("profileIdWaitMs",5000).put("rawText","private must not escape"))
    @Test fun diagnosticsKeepOnlyBoundedNumericIdentityFlags(){val e=ProfileReadFailure.fromReply("PROFILE_IDENTITY_NOT_CONFIRMED",reply());assertEquals(mapOf("profileIdReason" to 4,"profileIdWaitMs" to 5000),e.stats);assertFalse(e.toString().contains("private"));assertFalse(e.stats.toString().contains("private"))}
    @Test fun failedRepliesCannotSmuggleBusinessRowsOrStringDiagnostics(){assertTrue(runCatching{ProfileReadFailure.fromReply("PROFILE_IDENTITY_NOT_CONFIRMED",reply().put("rows",JSONArray().put(JSONObject().put("text","private"))))}.isFailure);val bad=reply();bad.getJSONObject("stats").put("profileIdReason","private");assertTrue(runCatching{ProfileReadFailure.fromReply("PROFILE_IDENTITY_NOT_CONFIRMED",bad)}.isFailure)}
    @Test fun stageCountersAreExplicitlyWhitelistedAndBounded(){
        val input=reply();val stats=input.getJSONObject("stats")
        for(key in listOf("profileIdCards","profileIdLinks","profileIdAuthorProofs","profileIdScripts","profileIdJsonParsed","profileIdStructuredPosts","profileIdConflicts","profileIdOversize","profileIdDomAuthors","profileIdDialogs","profileIdPasswords","profileIdLoginForms"))stats.put(key,12)
        stats.put("profileActorId","61563667387467").put("profileDocumentUrl","https://private.invalid/")
        val result=ProfileReadFailure.fromReply("PROFILE_IDENTITY_NOT_CONFIRMED",input)
        assertEquals(14,result.stats.size);assertEquals(12,result.stats["profileIdJsonParsed"])
        assertFalse(result.stats.containsKey("profileActorId"));assertFalse(result.stats.containsKey("profileDocumentUrl"))
        stats.put("profileIdCards",5001);assertTrue(runCatching{ProfileReadFailure.fromReply("PROFILE_IDENTITY_NOT_CONFIRMED",input)}.isFailure)
    }
}
