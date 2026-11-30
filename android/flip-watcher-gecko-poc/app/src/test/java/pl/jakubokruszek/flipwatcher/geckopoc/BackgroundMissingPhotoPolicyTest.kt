package pl.jakubokruszek.flipwatcher.geckopoc

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class BackgroundMissingPhotoPolicyTest {
    private val group="1234567890123"
    private fun row(id:String="1655103482946827")=DesktopRow(id,"https://www.facebook.com/groups/$group/posts/$id/","DOM",319000.0,"EXPLICIT_TOTAL",42.0,2,null,null,null,"SELL_PROPERTY",true,0,"CANDIDATE")
    @Test fun onlyMissingConfirmedOwnSalesAreSelectedAndQueueIsBounded(){
        val rows=listOf(row(),row(),row("1655103482946828"),row("1655103482946829").copy(intent="RENT_OFFER"),row("1655103482946830").copy(qualification="CONFLICT"),row("1655103482946831").copy(permalink="https://www.facebook.com/groups/999999/posts/1655103482946831/"))+ (40..49).map{row("16551034829468$it")}
        val selected=BackgroundMissingPhotoPolicy.candidates(rows,group){it=="1655103482946828"}
        assertEquals(3,selected.size);assertEquals(3,selected.map{it.postId}.distinct().size)
        assertTrue(selected.all{it.qualification=="CANDIDATE"&&it.intent=="SELL_PROPERTY"&&ReviewDataGate.matches(it.permalink,group,it.postId)})
    }
    @Test fun savedResultsSurviveOptionalFailureAndNoImageAndDoNotCountAsSuccess()=runBlocking {
        val rows=(27..29).map{row("16551034829468$it")};var calls=0
        val stats=BackgroundMissingPhotoPolicy.run(rows,group,{false},175000,{true},{0}){calls++;when(calls){1->error("NO_PORT");2->false;else->true}}
        assertEquals(3,calls);assertEquals(1,stats["photoDetailCompleted"]);assertEquals(1,stats["photoDetailFailed"]);assertEquals(1,stats["photoDetailUnresolved"])
        assertEquals(0,rows[0].photos)
    }
    @Test fun sourceDeadlineReserveAndCancellationPreventFurtherWork()=runBlocking {
        var calls=0;val rows=listOf(row())
        val stats=BackgroundMissingPhotoPolicy.run(rows,group,{false},29999,{true},{0}){calls++;true}
        assertEquals(0,calls);assertEquals(0,stats["photoDetailAttempts"])
        BackgroundMissingPhotoPolicy.run(rows,group,{false},175000,{false},{0}){calls++;true};assertEquals(0,calls)
        try{BackgroundMissingPhotoPolicy.run(rows,group,{false},175000,{true},{0}){throw CancellationException("STOP")};fail("Cancellation must propagate")}
        catch(_:CancellationException){}
    }
    @Test fun sharedBudgetStopsAfterSlowDetailsInsteadOfExtendingSource()=runBlocking {
        val rows=(27..29).map{row("16551034829468$it")};var now=0L;var calls=0
        val stats=BackgroundMissingPhotoPolicy.run(rows,group,{false},175000,{true},{now}){calls++;now+=15000;false}
        assertEquals(2,calls);assertEquals(2,stats["photoDetailAttempts"]);assertEquals(30000,stats["photoDetailElapsedMs"])
    }
}
