package pl.jakubokruszek.flipwatcher.geckopoc

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DesktopPreviewTest {
    private val group=PocPolicy.APPROVED_GROUP_ID
    private val target="https://www.facebook.com/groups/$group/"
    private val nonce="12345678-1234-1234-1234-123456789012"
    private fun row(id:String="550000000000001")=JSONObject().put("postId",id).put("permalink","https://www.facebook.com/groups/$group/posts/$id/").put("layer","MIXED")
        .put("price",319000).put("priceSource","EXPLICIT_TOTAL").put("area",42.42).put("rooms",2).put("district","Polesie").put("neighborhood","Retkinia").put("street",JSONObject.NULL)
        .put("intent","SELL_PROPERTY").put("usable",true).put("photos",1).put("qualification","CANDIDATE")
    private fun message(rows:JSONArray=JSONArray().put(row())):JSONObject {
        val stats=JSONObject(DesktopProtocol.emptyStats()).put("candidates",rows.length()).put("verified",1).put("desktop",1)
        return JSONObject().put("type","desktopPreviewResult").put("nonce",nonce).put("status","OK").put("reason","DONE").put("rows",rows).put("stats",stats)
    }
    @Test fun notificationCountsAreBoundedAndCannotClaimCloseWithoutDetection(){
        for((detected,closed) in listOf(0 to 1,2 to 0,1 to 2)){
            val j=JSONObject(DesktopProtocol.emptyStats()).put("noticeDetected",detected).put("noticeClosed",closed);assertNull(DesktopProtocol.parseStats(j))
        }
    }
    @Test fun priorEightyCounterHistoryRemainsReadableWithoutWriteback(){
        val j=JSONObject(DesktopSummary.create("EMPTY",1).encode());for(key in DesktopProtocol.statKeys.drop(80))j.getJSONObject("stats").remove(key)
        val raw=j.toString();val decoded=DesktopSummary.decode(raw)!!;assertEquals(0,decoded.stats.getValue("noticeDetected"));assertEquals(0,decoded.stats.getValue("noticeClosed"));assertEquals(raw,j.toString())
    }
    @Test fun blockedNoticeReturnsOnlyNoGoCountsAndNoRows(){
        val j=message(JSONArray()).put("status","STOP").put("reason","NOTICE_BLOCKED");j.getJSONObject("stats").put("noticeDetected",1).put("noticeReason",1)
        val reply=DesktopProtocol.parse(j,nonce)!!;assertTrue(reply.rows.isEmpty());val summary=DesktopSummary.create("NOTICE_BLOCKED",1,reply)
        assertEquals("NO_GO",summary.verdict);assertEquals(1,summary.stats.getValue("noticeDetected"));assertFalse(summary.report().contains("/groups/"))
        assertNull(DesktopProtocol.parse(message().put("status","STOP").put("reason","NOTICE_BLOCKED"),nonce))
    }
    @Test fun noticeAuditUsesOnlyBoundedFixedCodesAndCounters(){
        for((key,value) in listOf("noticeReason" to 13,"noticeModals" to 65,"noticeVisible" to 1,"noticeNameSource" to 4))assertNull(DesktopProtocol.parseStats(JSONObject(DesktopProtocol.emptyStats()).put(key,value)))
        assertNull(DesktopProtocol.parse(message(JSONArray()).put("status","STOP").put("reason","NOTICE_BLOCKED"),nonce))
    }
    @Test fun priorEightyTwoCounterHistoryRetainsTheOriginalStopWithoutInventingDetails(){
        val j=JSONObject(DesktopSummary.create("NOTICE_BLOCKED",1).encode());for(key in DesktopProtocol.statKeys.drop(82))j.getJSONObject("stats").remove(key)
        val raw=j.toString();val decoded=DesktopSummary.decode(raw)!!;assertEquals("NOTICE_BLOCKED",decoded.reason);assertEquals(0,decoded.stats.getValue("noticeReason"));assertTrue(decoded.report().contains("Starszy wynik"));assertEquals(raw,j.toString())
    }
    @Test fun blockedNoticeReportKeepsVerifiedContextAndDoesNotInventUnperformedMeasurements(){
        val j=message(JSONArray()).put("status","STOP").put("reason","NOTICE_BLOCKED");j.getJSONObject("stats").put("noticeReason",1).put("noticeModals",1).put("noticeVisible",1)
        val reply=DesktopProtocol.parse(j,nonce)!!;val report=DesktopSummary.create("NOTICE_BLOCKED",1,reply).report()
        assertTrue(report.contains("kod 1"));assertTrue(report.contains("Kontekst grupy potwierdzony: 1"));assertTrue(report.contains("Pozostałe liczniki nie zostały pobrane"));assertFalse(report.contains("Żądania danych"));assertFalse(report.contains("nie znaleziono dozwolonego kontenera"))
    }
    @Test fun freshConsentAndOneObjectPerAttempt(){val g=DesktopTrial(target,{0L});assertFalse(g.begin(false));assertFalse(g.begin(true));assertFalse(g.active)}
    @Test fun gateAllowsOnlyOneNativeLoadAndBoundedSameGroupHttpRedirects(){
        val g=DesktopTrial(target,{0L});assertTrue(g.begin(true));assertTrue(g.location(target));assertFalse(g.located);assertTrue(g.armed())
        assertTrue(g.request(target,false,false,false));assertTrue(g.location(target));assertTrue(g.located)
        val canonical=target.replace("www.facebook.com","m.facebook.com");assertTrue(g.request(canonical,true,false,false));assertTrue(g.location(canonical))
        assertFalse(g.request(target,false,false,false));assertEquals("NAVIGATION",g.reason)
    }
    @Test fun unsafeDestinationGestureAndNewWindowAlwaysStop(){
        for(mode in 0..4){val g=DesktopTrial(target,{0L});g.begin(true);g.armed();assertFalse(g.request(if(mode==0)target.replace(group,"other") else if(mode==1)target+"?private=1" else target,false,mode==2,mode==3||mode==4));assertFalse(g.active)}
    }
    @Test fun desktopDeadlineIsSharedAndCannotBeRenewedByPhase(){var clock=0L;val g=DesktopTrial(target,{clock});g.begin(true);g.armed();g.request(target,false,false,false);clock=59_999;g.waitFor(DesktopTrial.Phase.FRESHNESS);assertTrue(g.tick());clock=60_000;assertFalse(g.tick());assertEquals("DEADLINE_FRESHNESS",g.reason);assertFalse(g.location(target));assertFalse(g.complete())}
    @Test fun pageAndNativeFocusWaitsUseTheOriginalDeadline(){
        for(phase in listOf(DesktopTrial.Phase.PAGE,DesktopTrial.Phase.FOCUS)){
            var clock=0L;val g=DesktopTrial(target,{clock});assertTrue(g.begin(true));g.armed();g.request(target,false,false,false);g.location(target)
            clock=59_900;g.waitFor(phase);assertEquals(100L,g.remainingMs);assertFalse(g.complete())
            clock=60_000;assertFalse(g.tick());assertEquals("DEADLINE_${phase.name}",g.reason);assertNull(g.requested)
        }
    }
    @Test fun cancelledPageOrFocusWaitCannotResumeFromALateReadyCallback(){
        for(phase in listOf(DesktopTrial.Phase.PAGE,DesktopTrial.Phase.FOCUS)){
            val g=DesktopTrial(target,{0L});g.begin(true);g.armed();g.request(target,false,false,false);g.location(target);g.waitFor(phase)
            g.stop("CANCELLED");g.waitFor(DesktopTrial.Phase.READING);assertFalse(g.complete());assertFalse(g.tick());assertEquals("CANCELLED",g.reason)
        }
    }
    @Test fun pausedGateRejectsLateCallbacksAndConfirmation(){val g=DesktopTrial(target,{0L});g.begin(true);g.armed();g.stop("PAUSED");assertFalse(g.request(target,false,false,false));assertFalse(g.location(target));assertFalse(g.complete());assertEquals("PAUSED",g.reason)}
    @Test fun completionRequiresRealRequestLocationAndReadingPhase(){val g=DesktopTrial(target,{0L});g.begin(true);g.armed();assertFalse(g.complete());g.request(target,false,false,false);g.location(target);assertFalse(g.complete());g.waitFor(DesktopTrial.Phase.READING);assertTrue(g.complete());assertEquals("DONE",g.reason)}
    @Test fun exactFieldsSurviveOnlyValidBoundedPrivateProtocol(){val p=DesktopProtocol.parse(message(),nonce)!!;assertEquals(1,p.rows.size);assertEquals(319000.0,p.rows[0].price!!,0.01);assertEquals(42.42,p.rows[0].area!!,0.01);assertEquals(2,p.rows[0].rooms);assertEquals("Retkinia",p.rows[0].neighborhood)}
    @Test fun foreignPhotoFakeAndDuplicateIdentitiesAreRejected(){
        for(r in listOf(row().put("permalink",row().getString("permalink").replace(group,"other")),row().put("permalink","https://www.facebook.com/photo/?fbid=550000000000001"),row().put("postId","TOKEN"),row().put("permalink",row().getString("permalink")+"?token=private")))assertNull(DesktopProtocol.parse(message(JSONArray().put(r)),nonce))
        assertNull(DesktopProtocol.parse(message(JSONArray().put(row()).put(row())),nonce))
        val many=JSONArray();repeat(21){many.put(row((550000000000001L+it).toString()))};assertNull(DesktopProtocol.parse(message(many),nonce))
    }
    @Test fun rawContentAndBadSchemasNeverEnterApp(){for(key in listOf("text","author","cookie","token","imageUrl"))assertNull(DesktopProtocol.parse(message(JSONArray().put(row().put(key,"PRIVATE"))),nonce));assertNull(DesktopProtocol.parse(message().put("raw","PRIVATE"),nonce));assertNull(DesktopProtocol.parse(message(),"wrong"));assertNull(DesktopProtocol.parse(message().put("stats",JSONObject().put("post_id",550000000000001)),nonce))}
    @Test fun invalidFieldTypesRangesAndConflictSourcesFailClosed(){for((key,value) in listOf("price" to -1,"area" to "42","rooms" to 2.5,"photos" to 21,"district" to "PRIVATE","intent" to "PRIVATE","priceSource" to "NONE","qualification" to "PRIVATE"))assertNull(DesktopProtocol.parse(message(JSONArray().put(row().put(key,value))),nonce))}
    @Test fun summaryPersistsOnlyFixedAggregateAndCannotRestorePostData(){val reply=DesktopProtocol.parse(message(),nonce)!!;val s=DesktopSummary.create("DONE",1,reply);assertEquals("CONDITIONAL_GO",s.verdict);assertEquals(1,s.offers);assertFalse(s.encode().contains("550000000000001"));assertFalse(s.encode().contains("319000"));assertFalse(s.encode().contains("Retkinia"));assertFalse(s.report().contains("/groups/"));assertEquals(s.report(),DesktopSummary.decode(s.encode())!!.report())}
    @Test fun unsafeAndNonSaleRowsCannotProduceGo(){val reply=DesktopProtocol.parse(message(),nonce)!!;assertEquals("NO_GO",DesktopSummary.create("CONTEXT",1,reply).verdict);val wanted=reply.copy(rows=reply.rows.map{it.copy(intent="BUY_PROPERTY",price=null)});assertEquals("NO_GO",DesktopSummary.create("DONE",1,wanted).verdict);assertEquals("NO_GO",DesktopSummary.create("DONE",1,reply.copy(rows=emptyList())).verdict)}
    @Test fun persistedSummaryRejectsExtraFieldsUnknownReasonsAndRawMapKeys(){val s=DesktopSummary.create("DONE",1,DesktopProtocol.parse(message(),nonce)!!);assertNull(DesktopSummary.decode(JSONObject(s.encode()).put("postId","PRIVATE").toString()));assertNull(DesktopSummary.decode(JSONObject(s.encode()).put("reason","PRIVATE").toString()));assertNull(DesktopSummary.decode(JSONObject(s.encode()).put("stats",JSONObject().put("PRIVATE",1)).toString()));assertEquals("PROTOCOL",DesktopSummary.create("DONE",1,DesktopReply("OK","DONE",emptyList(),mapOf("PRIVATE" to 1))).reason)}
    @Test fun thirtyStepsAreAcceptedButOverLimitAndInventedMovesAreRejected(){
        val valid=message();valid.getJSONObject("stats").put("scrollSteps",30).put("scrollMoves",29)
        assertNotNull(DesktopProtocol.parse(valid,nonce))
        for((steps,moves) in listOf(31 to 30,30 to 31)){
            val bad=message();bad.getJSONObject("stats").put("scrollSteps",steps).put("scrollMoves",moves)
            assertNull(DesktopProtocol.parse(bad,nonce))
        }
    }
    @Test fun scrollTimingAndStallsAreBoundedAndCannotCarryUnknownFields(){
        val ok=message();ok.getJSONObject("stats").put("scrollElapsedMs",30000).put("scrollSteps",30).put("scrollMoves",3).put("scrollStalls",27).put("scrollAtEnd",2).put("scrollNoTarget",5)
        assertNotNull(DesktopProtocol.parse(ok,nonce))
        for((key,value) in listOf("scrollElapsedMs" to 30001,"scrollStalls" to 28,"scrollAtEnd" to 513,"scrollNoTarget" to 31)){
            val bad=JSONObject(ok.toString());bad.getJSONObject("stats").put(key,value);assertNull(DesktopProtocol.parse(bad,nonce))
        }
    }
    @Test fun priorThirtyStatHistoryIsReadableWithoutMutatingStoredHistory(){
        val old=JSONObject(DesktopSummary.create("DONE",1,DesktopProtocol.parse(message(),nonce)!!).encode())
        for(key in DesktopProtocol.statKeys.drop(30))old.getJSONObject("stats").remove(key)
        val raw=old.toString();val restored=DesktopSummary.decode(raw)!!
        assertEquals(0,restored.stats.getValue("scrollElapsedMs"));assertEquals(raw,old.toString())
    }
    @Test fun tailRecoveryAndFocusCountersAreStrictlyBounded(){
        val ok=message();ok.getJSONObject("stats").put("scrollSteps",4).put("scrollMoves",3).put("scrollTailAttempts",2).put("scrollTailMoves",1).put("pageFocused",1).put("pageVisible",1)
        assertNotNull(DesktopProtocol.parse(ok,nonce))
        for((key,value) in listOf("scrollTailAttempts" to 3,"scrollTailMoves" to 3,"pageFocused" to 2,"pageVisible" to 2)){
            val bad=JSONObject(ok.toString());bad.getJSONObject("stats").put(key,value);assertNull(DesktopProtocol.parse(bad,nonce))
        }
    }
    @Test fun priorThirtyFourStatHistoryRemainsReadableWithoutWriteback(){
        val old=JSONObject(DesktopSummary.create("DONE",1,DesktopProtocol.parse(message(),nonce)!!).encode())
        for(key in DesktopProtocol.statKeys.drop(34))old.getJSONObject("stats").remove(key)
        val raw=old.toString();assertEquals(0,DesktopSummary.decode(raw)!!.stats.getValue("scrollTailAttempts"));assertEquals(raw,old.toString())
    }
    @Test fun documentProofRequiresExactNonceUuidAndFiniteOriginWithoutRawExtras(){
        val j=JSONObject().put("type","desktopDocumentProof").put("nonce",nonce).put("documentId","11111111-1111-4111-8111-111111111111").put("timeOrigin",1000.0)
        val p=DesktopProtocol.documentProof(j,nonce)!!;assertEquals(1000.0,p.timeOrigin,0.0);assertFalse(p.toString().contains(p.documentId))
        assertNull(DesktopProtocol.documentProof(j,"wrong"))
        for((key,value) in listOf("documentId" to "not-a-uuid","timeOrigin" to "1000","timeOrigin" to -1,"raw" to "PRIVATE"))assertNull(DesktopProtocol.documentProof(JSONObject(j.toString()).put(key,value),nonce))
    }
    @Test fun automaticTrialOutlivesOldCapButCannotRenewItsDeadline(){
        var clock=0L;val gate=DesktopTrial(target,{clock},automatic=true)
        assertTrue(gate.begin(true));assertTrue(gate.armed());assertTrue(gate.request(target,false,false,false));assertTrue(gate.location(target))
        clock=90_000;gate.waitFor(DesktopTrial.Phase.READING);assertTrue(gate.tick())
        clock=150_000;assertFalse(gate.tick());assertEquals("DEADLINE_READING",gate.reason);assertFalse(gate.begin(true))
    }
    @Test fun automaticProtocolAcceptsNinetySecondsAndRejectsOverflow(){
        val stats=JSONObject(DesktopProtocol.emptyStats()).put("scrollElapsedMs",90000)
        assertNotNull(DesktopProtocol.parseStats(stats,50))
        assertNull(DesktopProtocol.parseStats(stats))
        stats.put("scrollElapsedMs",90001);assertNull(DesktopProtocol.parseStats(stats,50))
    }
    @Test fun automaticFullReadAccepts120MeasuredMovesButRejects121(){
        val stats=JSONObject(DesktopProtocol.emptyStats()).put("scrollElapsedMs",90000)
            .put("scrollFast",1).put("scrollCadenceMs",750).put("scrollSteps",120).put("scrollMoves",120).put("scrollHit",120)
            .put("scrollNativeSteps",120).put("scrollNativeMoves",120).put("nativeRequests",120)
        assertNotNull(DesktopProtocol.parseStats(stats,50))
        stats.put("scrollSteps",121);assertNull(DesktopProtocol.parseStats(stats,50))
        stats.put("scrollSteps",60).put("scrollMoves",60).put("scrollHit",60).put("scrollNativeSteps",0).put("scrollNativeMoves",0).put("nativeRequests",0).put("scrollElapsedMs",30000).put("scrollCadenceMs",500)
        assertNotNull(DesktopProtocol.parseStats(stats));stats.put("scrollSteps",61);assertNull(DesktopProtocol.parseStats(stats))
    }
}
