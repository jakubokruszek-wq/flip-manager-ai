package pl.jakubokruszek.flipwatcher.geckopoc
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
class PhotoDocumentReadinessTest {
    private val nonce="12345678-1234-1234-1234-123456789012"
    private fun reply(state:String="interactive",blocked:Boolean=false)=JSONObject().put("type","photoDocumentReadinessResult").put("nonce",nonce).put("readiness",JSONObject().put("readyState",state).put("blocked",blocked))
    @Test fun statesAndBlockersRemainDistinct(){assertEquals("loading",PhotoDocumentReadiness.parse(reply("loading"),nonce)?.state);assertEquals(false,PhotoDocumentReadiness.parse(reply(),nonce)?.blocked);assertEquals(true,PhotoDocumentReadiness.parse(reply(blocked=true),nonce)?.blocked)}
    @Test fun staleRepliesAndMalformedStatesNeverEstablishReadiness(){assertNull(PhotoDocumentReadiness.parse(reply(),"other"));assertNull(PhotoDocumentReadiness.parse(reply("unexpected"),nonce));assertNull(PhotoDocumentReadiness.parse(reply().put("type","probeResult"),nonce));assertNull(PhotoDocumentReadiness.parse(reply().put("readiness",JSONObject().put("readyState","interactive").put("blocked","false")),nonce))}
}
