package pl.jakubokruszek.flipwatcher.geckopoc

import org.json.JSONObject

/** A fresh port-scoped readiness response; contains no page text or DOM census. */
internal data class PhotoDocumentReadiness(val state:String,val blocked:Boolean) {
    companion object {
        fun parse(reply:JSONObject?,nonce:String):PhotoDocumentReadiness? {
            if(reply==null||reply.optString("type")!="photoDocumentReadinessResult"||reply.optString("nonce")!=nonce)return null
            val value=reply.optJSONObject("readiness")?:return null
            val state=value.opt("readyState") as? String?:return null
            val blocked=value.opt("blocked") as? Boolean?:return null
            if(state !in setOf("loading","interactive","complete"))return null
            return PhotoDocumentReadiness(state,blocked)
        }
    }
}
