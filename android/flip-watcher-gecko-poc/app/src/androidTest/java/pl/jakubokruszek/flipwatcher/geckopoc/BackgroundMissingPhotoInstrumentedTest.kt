package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class BackgroundMissingPhotoInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private val group="1234567890123";private val id="1655103482946827"
    private fun row()=DesktopRow(id,"https://www.facebook.com/groups/$group/posts/$id/","DOM",319000.0,"EXPLICIT_TOTAL",42.0,2,null,null,null,"SELL_PROPERTY",true,0,"CANDIDATE")
    private fun server(transform:(String)->String={it})=LoopbackFixtureServer(pages=mapOf("/groups/$group/posts/$id/" to "background-detail-photo")){name->runCatching{transform(context.assets.open(name).bufferedReader().use{it.readText()})}.getOrNull()}
    @Test fun exactOwnDetailScrollsOffscreenImageIntoViewAndCopiesOnlyOwnedPixels()=runBlocking {
        val server=server();val images=DesktopThumbnails(50)
        try {
            val original=row()
            val saved=withTimeout(30000){BackgroundMissingPhotoScan(context).captureFixture(group,original,"http://127.0.0.1:${server.port}/groups/$group/posts/$id/",images){true}}
            assertTrue("Own detail photo must be committed",saved);assertEquals(1,images.rows(id).size)
            assertTrue(images.rows(id)[0].width<=192);assertTrue(images.rows(id)[0].height<=144)
            val encoded=BackgroundPhotoEncoding.encode(listOf(original),images)
            assertEquals(1,encoded.size);assertEquals(id,encoded[0].postId);assertTrue(encoded[0].jpeg.isNotEmpty())
            assertEquals(0,original.photos);assertEquals(319000.0,original.price)
        }finally{images.clear();server.close()}
    }
    @Test fun foreignRootCannotSupplyPhotoEvenOnExactRequestedPermalink()=runBlocking {
        val server=server{it.replace("/posts/$id/","/posts/9999999999999/")};val images=DesktopThumbnails(50)
        try {
            val captured=withTimeout(30000){BackgroundMissingPhotoScan(context).captureFixture(group,row(),"http://127.0.0.1:${server.port}/groups/$group/posts/$id/",images){true}}
            assertFalse(captured);assertEquals(0,images.count)
        }finally{images.clear();server.close()}
    }
    @Test fun trueTextOnlyPostKeepsItsFactsWithoutInventingAPhoto()=runBlocking {
        val server=server{it.replace(Regex("<img[^>]+>"),"")};val images=DesktopThumbnails(50)
        try {
            val original=row()
            assertFalse(withTimeout(30000){BackgroundMissingPhotoScan(context).captureFixture(group,original,"http://127.0.0.1:${server.port}/groups/$group/posts/$id/",images){true}})
            assertEquals(0,images.count);assertEquals("SELL_PROPERTY",original.intent);assertEquals(42.0,original.area)
        }finally{images.clear();server.close()}
    }
}
