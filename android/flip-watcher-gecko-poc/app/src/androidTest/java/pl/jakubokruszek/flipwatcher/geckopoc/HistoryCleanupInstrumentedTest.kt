package pl.jakubokruszek.flipwatcher.geckopoc
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
@RunWith(AndroidJUnit4::class)
class HistoryCleanupInstrumentedTest {
 private val context:Context=ApplicationProvider.getApplicationContext()
 private val group=WatcherGroups.configured.first()
 private val device="11111111-1111-4111-8111-111111111119"
 private fun row(id:String)=DesktopRow(id,group.postUrl(id),"DOM",319000.0,"EXPLICIT_TOTAL",42.0,2,null,null,null,"SELL_PROPERTY",true,0)
 private fun enqueue(id:String)=WatcherOutbox(context).use{it.enqueue(device,group,SavedResult(System.currentTimeMillis(),listOf(row(id)),emptyList(),emptyList(),mapOf(id to "Sprzedam mieszkanie Łódź 42 m2 za 319000 zł")))}
 @Test fun failedServerAcknowledgementKeepsLocalPayloadAndSuccessfulRetryErasesIt(){
  context.deleteDatabase("watcher-outbox-v1.db");var applyFails=true;var calls=0
  val cutoff=System.currentTimeMillis();val stamp=java.time.format.DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(java.time.Instant.ofEpochMilli(cutoff))
  SavedCleanup.fixtureRemote={_,_,_,expected->calls++;if(expected!=null&&applyFails)throw java.io.IOException("offline");WatcherUpload.CleanupPlan(stamp,"a".repeat(32),1,0,1,expected!=null)}
  try{
   enqueue("550000000000119")
   WatcherOutbox(context).use{it.writableDatabase.execSQL("UPDATE outbox SET saved_at=?",arrayOf(cutoff-1000))}
   val preview=SavedCleanup.preview(context,group.id,cutoff)
   assertEquals(1,preview.queue.rows)
   try{SavedCleanup.apply(context,group.id,cutoff,preview);fail("Server failure must abort local deletion")}catch(_:java.io.IOException){}
   WatcherOutbox(context).use{q->assertEquals(1,q.cleanupPreview(group.id,cutoff).rows);assertTrue(q.readableDatabase.rawQuery("SELECT length(body) FROM outbox",null).use{it.moveToFirst();it.getInt(0)}>0)}
   applyFails=false;SavedCleanup.apply(context,group.id,cutoff,preview)
   WatcherOutbox(context).use{q->assertEquals(0,q.cleanupPreview(group.id,cutoff).rows);assertEquals(0,q.readableDatabase.rawQuery("SELECT length(body) FROM outbox",null).use{it.moveToFirst();it.getInt(0)})}
   assertEquals(3,calls)
  }finally{SavedCleanup.fixtureRemote=null;context.deleteDatabase("watcher-outbox-v1.db")}
 }
 @Test fun serverDeletionEventsEraseOnlyOldPayloadAndCannotReplayAnAcknowledgedCursor(){
  context.deleteDatabase("watcher-outbox-v1.db");val prefs=WatcherAutomation.preferences(context);val old=prefs.getLong("last_cleanup_event",0)
  try{
   prefs.edit().remove("last_cleanup_event").commit();enqueue("550000000000120");enqueue("550000000000121")
   val cutoff=System.currentTimeMillis()-14*86400000L
   WatcherOutbox(context).use{it.writableDatabase.execSQL("UPDATE outbox SET saved_at=? WHERE post=?",arrayOf<Any>(cutoff-1000,"550000000000120"))}
   SavedCleanup.applyServerEvents(context,listOf(WatcherUpload.CleanupEvent(1,null,cutoff)))
   assertEquals(1L,prefs.getLong("last_cleanup_event",0))
   SavedCleanup.applyServerEvents(context,listOf(WatcherUpload.CleanupEvent(1,null,System.currentTimeMillis())))
   WatcherOutbox(context).use{q->assertEquals(1,q.cleanupPreview(group.id,System.currentTimeMillis()).rows);assertEquals(1,q.readableDatabase.rawQuery("SELECT COUNT(*) FROM removed_posts",null).use{it.moveToFirst();it.getInt(0)})}
  }finally{prefs.edit().putLong("last_cleanup_event",old).commit();context.deleteDatabase("watcher-outbox-v1.db")}
 }
 @Test fun datedRetentionPreservesUnknownAgeButExplicitFullDeletionIncludesIt(){
  context.deleteDatabase("watcher-outbox-v1.db")
  try{
   enqueue("550000000000122")
   WatcherOutbox(context).use{q->
    q.writableDatabase.execSQL("UPDATE outbox SET saved_at=NULL")
    val cutoff=System.currentTimeMillis()
    assertEquals(0,q.cleanupPreview(group.id,cutoff).rows)
    q.retainHistory(cutoff);assertEquals(1,q.cleanupPreview(group.id,cutoff,true).rows)
    q.cleanup(group.id,cutoff,q.cleanupPreview(group.id,cutoff,true),true)
    assertEquals(0,q.cleanupPreview(group.id,cutoff,true).rows)
   }
  }finally{context.deleteDatabase("watcher-outbox-v1.db")}
 }
}
