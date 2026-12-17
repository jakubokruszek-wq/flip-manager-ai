package pl.jakubokruszek.flipwatcher.geckopoc
import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
class HistoryCleanupProtocolTest {
 @Test fun cleanupAcknowledgementMustMatchDateAndApplyMode(){
  val before="2026-12-01T00:00:00.000Z"
  val body=JSONObject().put("ok",true).put("before",before).put("token","a".repeat(32)).put("total",1).put("protectedCount",2).put("reports",3).put("applied",true)
  assertEquals(1,WatcherUpload.cleanupPlan(body,before,true).total)
  for((key,value)in listOf("ok" to false,"before" to "2026-12-02T00:00:00.000Z","token" to "bad","total" to -1,"applied" to false)){
   try{WatcherUpload.cleanupPlan(JSONObject(body.toString()).put(key,value),before,true);fail(key)}catch(_:Exception){}
  }
 }
 @Test fun eventCursorMustIncreaseAndEventsCannotSelectAnInvalidSourceOrFutureDate(){
  val row=JSONObject().put("id",2).put("source_id","profile:61563667387467").put("before_at","2026-12-01T00:00:00Z")
  val body=JSONObject().put("ok",true).put("events",JSONArray().put(row));val now=java.time.Instant.parse("2026-12-02T00:00:00Z").toEpochMilli()
  assertEquals(2L,WatcherUpload.cleanupEvents(body,1,now).single().id)
  for(patch in listOf(JSONObject(row.toString()).put("id",1),JSONObject(row.toString()).put("source_id","../all"),JSONObject(row.toString()).put("before_at","2027-01-01T00:00:00Z"))){
   try{WatcherUpload.cleanupEvents(JSONObject().put("ok",true).put("events",JSONArray().put(patch)),1,now);fail("Invalid event accepted")}catch(_:Exception){}
  }
 }
}
