package pl.jakubokruszek.flipwatcher.geckopoc

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class BackgroundMissingPhotoPolicyTest {
    private val group="1234567890123"
    private fun row(id:String="1655103482946827")=DesktopRow(id,"https://www.facebook.com/groups/$group/posts/$id/","DOM",319000.0,"EXPLICIT_TOTAL",42.0,2,null,null,null,"SELL_PROPERTY",true,0,"CANDIDATE")
    @Test fun babickiegoPosterAtPositionSixteenIsCheckedBeforeGenericPhotos(){
        val poster=checkNotNull(PosterSignals.read("Babickiego 8\nŁÓDŹ RETKINIA\n2 pokoje · 42,42 m²\nIzabela +48 500 000 000"))
        val feed=(1..20).map{row("11325344029434"+it).copy(intent="UNKNOWN",qualification="NO_TEXT",usable=false,photos=1,price=null,area=null)}
        val target=feed[15]
        val picks=BackgroundMissingPhotoPolicy.candidates(feed,group,rank={-1},scores=mapOf(target.postId to poster.score)){true}
        assertEquals(target,picks.first())
        assertEquals(6,picks.size)
        assertEquals(target,poster.completeConfirmed(target))
        val confirmed=target.copy(intent="SELL_PROPERTY",usable=true,qualification="MISSING_FIELDS")
        val merged=poster.completeConfirmed(confirmed)
        assertEquals(42.42,merged.area);assertEquals(2,merged.rooms);assertNull(merged.price)
        val conflict=confirmed.copy(rooms=3)
        assertEquals(conflict,poster.completeConfirmed(conflict))
        assertNull(PosterSignals.read("Wynajmę 2 pokoje · 42,42 m²"))
        assertNull(PosterSignals.read("2 pokoje · 42,42 m² i 58 m²"))
        assertNull(PosterSignals.read("Babickiego 8 +48 500 000 000"))
    }
    @Test fun timeForSixFastReadsButNeverSpendTheSaveReserve()=runBlocking {
        val feed=(10..19).map{row("11325344029434"+it)}
        for((end,expected) in listOf(175000L to 6,40000L to 3)){
            var clock=0L
            val stats=BackgroundMissingPhotoPolicy.run(feed,group,{false},end,{true},{clock}){_,attempt->
                clock+=5000;attempt.finish(PhotoDetailReason.NO_IMAGE)
            }
            assertEquals(expected,stats["photoDetailAttempts"])
            assertTrue(clock<=end-15000)
        }
    }
    @Test fun missingCaptionsGetAChanceEvenWithSalesAndShuffledFeed(){
        val photos=(1..7).map{row("422343265125809$it").copy(intent="UNKNOWN",qualification="NO_TEXT",usable=false,photos=1,price=null,area=null)}
        val sales=(1..3).map{row("165510348294682$it")}
        val tried=mutableListOf<String>()
        repeat(7){i->
            val feed=sales+if(i%2==0)photos else photos.reversed()
            val picks=BackgroundMissingPhotoPolicy.candidates(feed,group,rank={tried.indexOf(it)}){false}
            assertEquals(6,picks.size)
            assertTrue(picks[1] in photos)
            tried.add(picks[1].postId)
        }
        assertEquals(photos.map{it.postId}.toSet(),tried.toSet())
    }
    @Test fun prioritizeConfirmedSalesThenUnreadWithMediaAndRejectForeignPosts(){
        val unread=row().copy(intent="UNKNOWN",qualification="NO_TEXT",usable=false,price=null,area=null)
        val media=row("1655103482946828").copy(intent="UNKNOWN",qualification="NO_TEXT",usable=false,photos=1)
        val sale=row("1655103482946829")
        val foreign=unread.copy(permalink=unread.permalink.replace(group,"9999999"))
        val picked=BackgroundMissingPhotoPolicy.candidates(listOf(foreign,unread,media,sale),group){false}
        assertEquals(listOf(sale,media,unread),picked)
    }
    @Test fun sevenUnreadPostsRotateAcrossScansEvenWithTheSameFeedOrder(){
        val unread=(1..7).map{row("165510348294682$it").copy(intent="UNKNOWN",qualification="NO_TEXT",usable=false,photos=if(it==2)1 else 0)}
        val batches=listOf(0,3,6).map{offset->BackgroundMissingPhotoPolicy.candidates(unread,group,offset){false}}
        assertEquals(unread[1],batches.first().first())
        assertTrue(unread[4] in batches.first())
        assertEquals(unread.toSet(),batches.flatten().toSet())
    }
    @Test fun onlyMissingConfirmedOwnSalesAreSelectedAndQueueIsBounded(){
        val rows=listOf(row(),row(),row("1655103482946828"),row("1655103482946829").copy(intent="RENT_OFFER"),row("1655103482946830").copy(qualification="CONFLICT"),row("1655103482946831").copy(permalink="https://www.facebook.com/groups/999999/posts/1655103482946831/"))+ (40..49).map{row("16551034829468$it")}
        val selected=BackgroundMissingPhotoPolicy.candidates(rows,group){it=="1655103482946828"}
        assertEquals(6,selected.size);assertEquals(6,selected.map{it.postId}.distinct().size)
        assertTrue(selected.all{it.qualification=="CANDIDATE"&&it.intent=="SELL_PROPERTY"&&ReviewDataGate.matches(it.permalink,group,it.postId)})
    }
    @Test fun savedResultsSurviveOptionalFailureAndNoImageAndDoNotCountAsSuccess()=runBlocking {
        val rows=(27..29).map{row("16551034829468$it")};var calls=0
        val stats=BackgroundMissingPhotoPolicy.run(rows,group,{false},175000,{true},{0}){_,attempt->calls++;when(calls){1->error("NO_PORT");2->attempt.finish(PhotoDetailReason.NO_IMAGE);else->attempt.finish(PhotoDetailReason.CAPTURED)}}
        assertEquals(3,calls);assertEquals(1,stats["photoDetailCompleted"]);assertEquals(1,stats["photoDetailFailed"]);assertEquals(1,stats["photoDetailUnresolved"])
        assertEquals(0,rows[0].photos)
        assertEquals(PhotoDetailReason.EXCEPTION,stats["photoDetailReason1"])
        assertEquals(PhotoDetailReason.NO_IMAGE,stats["photoDetailReason2"])
        assertEquals(PhotoDetailReason.CAPTURED,stats["photoDetailReason3"])
        assertEquals(17,stats.size)
    }
    @Test fun detailReasonsPointToOriginalRowsAcrossRotations()=runBlocking {
        val unread=(1..7).map{row("165510348294682$it").copy(intent="UNKNOWN",qualification="NO_TEXT",usable=false)}
        val feed=listOf(row().copy(intent="RENT_OFFER"))+unread
        for(offset in 0..6){
            val ids=mutableListOf<String>()
            val stats=BackgroundMissingPhotoPolicy.run(feed,group,{false},175000,{true},{0},offset){r,a->
                ids.add(r.postId)
                a.finish(PhotoDetailReason.OWNER_FILTER)
            }
            assertEquals(6,ids.size)
            ids.take(3).forEachIndexed{i,id->assertEquals(id,feed[stats.getValue("photoDetailRow${i+1}")-1].postId)}
            if(offset==0)assertEquals(6,stats["photoDetailRow2"])
        }
    }
    @Test fun sourceDeadlineReserveAndCancellationPreventFurtherWork()=runBlocking {
        var calls=0;val rows=listOf(row())
        val stats=BackgroundMissingPhotoPolicy.run(rows,group,{false},29999,{true},{0}){_,attempt->calls++;attempt.finish(PhotoDetailReason.CAPTURED)}
        assertEquals(0,calls);assertEquals(0,stats["photoDetailAttempts"])
        BackgroundMissingPhotoPolicy.run(rows,group,{false},175000,{false},{0}){_,attempt->calls++;attempt.finish(PhotoDetailReason.CAPTURED)};assertEquals(0,calls)
        try{BackgroundMissingPhotoPolicy.run(rows,group,{false},175000,{true},{0}){_,_->throw CancellationException("STOP")};fail("Cancellation must propagate")}
        catch(_:CancellationException){}
    }
    @Test fun aSlowFirstLoadLeavesRoomForAnotherPostAndCannotExtendTheBudget(){
        assertEquals(22000L,BackgroundMissingPhotoPolicy.attemptBudget(40000L))
        assertEquals(18000L,BackgroundMissingPhotoPolicy.attemptBudget(18000L))
        assertEquals(15000L,BackgroundMissingPhotoPolicy.attemptBudget(15000L))
    }
    @Test fun sharedBudgetStopsAfterSlowDetailsInsteadOfExtendingSource()=runBlocking {
        val rows=(27..34).map{row("16551034829468$it")};var now=0L;var calls=0
        val stats=BackgroundMissingPhotoPolicy.run(rows,group,{false},175000,{true},{now}){_,attempt->calls++;now+=15000;attempt.finish(PhotoDetailReason.NO_IMAGE)}
        assertEquals(4,calls);assertEquals(4,stats["photoDetailAttempts"]);assertEquals(60000,stats["photoDetailElapsedMs"])
    }

    @Test fun interiorIsWeakerThanPosterAndIgnoresLowConfidence(){
        assertEquals(4,LocalInterior.weight(289,0.8f))
        assertEquals(2,LocalInterior.weight(157,0.6f))
        assertEquals(0,LocalInterior.weight(289,0.59f))
        assertEquals(0,LocalInterior.weight(366,0.99f))
    }

    @Test fun picturedSalesWithoutBodyGetRotatingSlotsOnlyForExactPosts(){
        val all=(1..5).map{row("165510348294682$it").copy(photos=1)}
        val rows=all+row().copy(intent="RENT_OFFER")
        val missing=rows.drop(1).map{it.postId}.toSet()
        val picked=BackgroundMissingPhotoPolicy.candidates(rows,group,rank={if(it==all[1].postId)0 else -1},needsText=missing){true}
        assertEquals(listOf(all[2],all[3],all[4],all[1]),picked)
    }
}
