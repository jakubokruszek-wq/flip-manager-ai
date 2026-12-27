package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/** Real Gecko/Android pipeline, delayed React-like disclosure and virtualized collapse. */
@RunWith(AndroidJUnit4::class)
class FullPostTextInstrumentedTest {
 private val context:Context=ApplicationProvider.getApplicationContext()
 @Test fun delayedOwnExpansionSurvivesLaterCollapseAndReachesFrozenUploadWithoutComments()=runBlocking {
  val path="/groups/$FIXTURE_GROUP_ID/"
  val server=LoopbackFixtureServer(pages=mapOf(path to "desktop-delayed-own-message")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
  try {
   val result=BackgroundWatcherScan(context).runFixture("http://127.0.0.1:${server.port}$path"){true}
   val id="550000000000091"
   val row=checkNotNull(result.rows.find{it.postId==id})
   val text=checkNotNull(result.postTexts[id])
   assertEquals("SELL_PROPERTY",row.intent)
   assertEquals(319000.0,row.price)
   assertEquals(42.0,row.area)
   assertTrue(text.contains("Pierwsze piętro w bloku"))
   assertTrue(text.contains("Cena 319000 zł"))
   assertFalse(text.contains("999999"))
   assertTrue((result.captureStats["textExpanded"]?:0)>0)
   WatcherOutbox(context).use{q->
    val device=java.util.UUID.randomUUID().toString()
    q.enqueue(device,WatcherGroup(FIXTURE_GROUP_ID,"fixture"),result)
    val item=checkNotNull(q.next(device,Long.MAX_VALUE))
    val body=JSONObject(item.body)
    assertEquals(2,body.getInt("version"))
    assertEquals(id,body.getJSONObject("row").getString("postId"))
    assertEquals(text,body.getString("postText"))
   }
  }finally{server.close()}
 }
}
