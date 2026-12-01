package pl.jakubokruszek.flipwatcher.geckopoc

import org.json.JSONObject

/** Bounded numeric identity evidence only; never document text or account data. */
internal class ProfileReadFailure(code:String,val stats:Map<String,Int>):IllegalStateException(code){
    companion object {
        private val keys=setOf("profileIdCurrent","profileIdMetaMatch","profileIdMetaForeign","profileIdCanonical","profileIdReason","profileIdWaitMs",
            "profileIdCards","profileIdLinks","profileIdAuthorProofs","profileIdScripts","profileIdJsonParsed",
            "profileIdStructuredPosts","profileIdConflicts","profileIdOversize","profileIdDomAuthors","profileIdDialogs","profileIdPasswords","profileIdLoginForms","profileIdWarmupSteps")
        fun fromReply(code:String,reply:JSONObject):ProfileReadFailure {
            require(code.matches(Regex("[A-Z_]{1,60}")))
            require(reply.getJSONArray("rows").length()==0&&reply.getJSONArray("postTexts").length()==0)
            val input=reply.getJSONObject("stats")
            val stats=keys.filter{input.has(it)}.associateWith{key->
                val value=input.get(key);require(value is Int&&value in 0..5000);value
            }
            return ProfileReadFailure(code,stats)
        }
    }
}
