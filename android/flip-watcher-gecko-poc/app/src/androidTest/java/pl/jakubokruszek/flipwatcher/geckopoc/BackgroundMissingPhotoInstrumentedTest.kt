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
    @Test fun saleWithoutNumbersReachesPendingOnlyWithStoredEvidence(){
        val isolated=object:android.content.ContextWrapper(context){
            override fun openOrCreateDatabase(name:String,mode:Int,factory:android.database.sqlite.SQLiteDatabase.CursorFactory?,errorHandler:android.database.DatabaseErrorHandler?)=
                super.openOrCreateDatabase("sale-queue-test.db",mode,factory,errorHandler)
            override fun getDatabasePath(name:String)=super.getDatabasePath("sale-queue-test.db")
        }
        val bitmap=android.graphics.Bitmap.createBitmap(160,120,android.graphics.Bitmap.Config.ARGB_8888)
        try{
            WatcherOutbox(isolated).use{db->
                val sale=row().copy(price=null,priceSource="NONE",area=null,rooms=null,photos=1)
                val selected=listOf(sale).filter(OfferQuality::queueCandidate)
                assertEquals(listOf(sale),selected)
                val result=SavedResult(System.currentTimeMillis(),selected,emptyList(),emptyList())
                val source=WatcherGroup(group,"Test")
                db.enqueue("fixture",source,result)
                assertNull(db.next("fixture",System.currentTimeMillis()))
                db.enqueue("fixture",source,result.copy(photos=listOf(ResultArchive.photo(id,0,false,bitmap))))
                val body=org.json.JSONObject(checkNotNull(db.next("fixture",System.currentTimeMillis())).body)
                assertEquals(1,body.getJSONArray("photos").length())
                val sent=body.getJSONObject("row")
                assertEquals(id,sent.getString("postId"))
                for(field in listOf("price","area","rooms"))assertTrue(sent.isNull(field))
            }
        }finally{bitmap.recycle();context.deleteDatabase("sale-queue-test.db")}
    }
    @Test fun galleryRoundTripUsesFirstCropAndLocalClear(){
        val isolated=object:android.content.ContextWrapper(context){
            override fun openOrCreateDatabase(name:String,mode:Int,factory:android.database.sqlite.SQLiteDatabase.CursorFactory?,errorHandler:android.database.DatabaseErrorHandler?)=
                super.openOrCreateDatabase("ocr-gallery-test.db",mode,factory,errorHandler)
            override fun getDatabasePath(name:String)=super.getDatabasePath("ocr-gallery-test.db")
        }
        val bitmap=android.graphics.Bitmap.createBitmap(160,120,android.graphics.Bitmap.Config.ARGB_8888)
        try{
            WatcherOutbox(isolated).use{db->
                OcrGallery.keep(db,WatcherGroup(group,"Test"),row(),bitmap,false)
                assertFalse(bitmap.isRecycled)
                val entry=checkNotNull(db.preview("gallery/$group/$id"))
                assertFalse(entry.getBoolean("text"))
                val bytes=android.util.Base64.decode(entry.getString("jpeg"),android.util.Base64.NO_WRAP)
                val copy=android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.size)
                assertEquals(480,copy.width);assertEquals(360,copy.height);copy.recycle()
                assertEquals(context.getDatabasePath("ocr-gallery-test.db").absolutePath,db.writableDatabase.path)
                db.clearPreviews();assertTrue(db.previewKeys().isEmpty())
            }
        }finally{bitmap.recycle();context.deleteDatabase("ocr-gallery-test.db")}
    }
    private fun server(transform:(String)->String={it})=LoopbackFixtureServer(pages=mapOf("/groups/$group/posts/$id/" to "background-detail-photo")){name->runCatching{transform(context.assets.open(name).bufferedReader().use{it.readText()})}.getOrNull()}
    @Test fun unreadFeedRowRecoversBoundDescriptionOnExactDetail()=runBlocking {
        val server=server()
        val images=DesktopThumbnails(50)
        try {
            val empty=row().copy(price=null,area=null,rooms=null,priceSource="NONE",intent="UNKNOWN",usable=false,qualification="NO_TEXT")
            val scan=BackgroundMissingPhotoScan(context)
            withTimeout(30000){scan.runFixture(group,listOf(empty),images,
                android.os.SystemClock.elapsedRealtime()+175000,{true},"http://127.0.0.1:${server.port}")}
            val detail=checkNotNull(scan.recovered[id])
            assertEquals("Sprzedam mieszkanie Łódź 42m2 cena 319000 zł",detail.ownText)
            assertEquals(319000.0,BackgroundPosterOcr.merge(empty,detail.row).price)
        }finally{images.clear();server.close()}
    }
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
    @Test fun productionQueueRecoversDelayedPhotoOnlyFeedUnitAndReportFitsBackendLimit()=runBlocking {
        val server=server { body->
            body.replace("<article role=\"article\">","<div data-pagelet=\"FeedUnit_0\">")
                .replace("</article>","</div>")
                .replace(Regex("<div data-ad-preview=\"message\">.*?</div>"),"")
                .replace("</body>","<script>const own=document.querySelector('[data-pagelet]');own.remove();setTimeout(()=>document.querySelector('main').append(own),1500);</script></body>")
        }
        val images=DesktopThumbnails(50)
        try {
            val stats=withTimeout(30000){BackgroundMissingPhotoScan(context).runFixture(group,listOf(row()),images,
                android.os.SystemClock.elapsedRealtime()+175000,{true},"http://127.0.0.1:${server.port}")}
            assertEquals(1,stats["photoDetailAttempts"]);assertEquals(1,stats["photoDetailCompleted"])
            assertEquals(PhotoDetailReason.CAPTURED,stats["photoDetailReason1"])
            assertTrue((stats["photoDetailReadAttempts"]?:0)>=1);assertEquals(1,images.rows(id).size)
            val renderer=listOf("groupCaptureAttempts","groupCaptureInactive","groupCaptureAspect","groupCaptureFrame","groupCaptureLate","groupCaptureError","groupCapturePending","groupCaptureCommitted","groupRenderedFrames","groupSurfaceResets").associateWith{0}
            val fullStats=DesktopProtocol.statKeys.associateWith{0}+renderer+stats
            val value=SavedResult(System.currentTimeMillis(),listOf(row()),emptyList(),BackgroundPhotoEncoding.encode(listOf(row()),images),captureStats=fullStats)
            val queue=mapOf("queuePending" to 0,"queueBlocked" to 0,"queueQualityHeld" to 0,"queueSent" to 0)
            val report=WatcherCaptureReport.create(context,"fixture","fixture",WatcherGroup(group,"Fixture"),value,"",1000,queue)
            assertTrue(report.getJSONObject("stats").length()<=160)
            assertEquals(1,report.getJSONObject("stats").getInt("photoDetailCompleted"))
            assertEquals(PhotoDetailReason.CAPTURED,report.getJSONObject("stats").getInt("photoDetailReason1"))
            assertTrue(report.getJSONObject("stats").has("capturedEpochDay"));assertTrue(report.getJSONObject("stats").has("queueSent"))
            assertEquals(1,report.getJSONArray("posts").getJSONObject(0).getInt("photos"))
        }finally{images.clear();server.close()}
    }
    @Test fun productionQueueDistinguishesForeignRootAndTrueTextOnlyFromTransportFailure()=runBlocking {
        for(foreign in listOf(true,false)){
            val server=server{body->if(foreign)body.replace("/posts/$id/","/posts/9999999999999/")else body.replace(Regex("<img[^>]+>"),"")}
            val images=DesktopThumbnails(50)
            try {
                val stats=withTimeout(30000){BackgroundMissingPhotoScan(context).runFixture(group,listOf(row()),images,
                    android.os.SystemClock.elapsedRealtime()+175000,{true},"http://127.0.0.1:${server.port}")}
                assertEquals(1,stats["photoDetailAttempts"]);assertEquals(0,stats["photoDetailCompleted"]);assertEquals(0,stats["photoDetailFailed"])
                assertEquals(if(foreign)PhotoDetailReason.OWN_POST_MISSING else PhotoDetailReason.NO_IMAGE,stats["photoDetailReason1"])
                assertEquals(0,images.count);assertEquals(1,stats["photoDetailUnresolved"])
            }finally{images.clear();server.close()}
        }
    }
    @Test fun productionQueueReportsRejectedNavigationWithoutInventingAnEmptyPost()=runBlocking {
        val server=LoopbackFixtureServer(redirects=mapOf("/groups/$group/posts/$id/" to "/groups/$group/posts/9999999999999/")){null}
        val images=DesktopThumbnails(50)
        try {
            val stats=withTimeout(30000){BackgroundMissingPhotoScan(context).runFixture(group,listOf(row()),images,
                android.os.SystemClock.elapsedRealtime()+175000,{true},"http://127.0.0.1:${server.port}")}
            assertEquals(PhotoDetailReason.NAVIGATION,stats["photoDetailReason1"]);assertEquals(0,images.count)
            assertEquals(0,stats["photoDetailCompleted"]);assertEquals(1,stats["photoDetailUnresolved"])
        }finally{images.clear();server.close()}
    }

}
