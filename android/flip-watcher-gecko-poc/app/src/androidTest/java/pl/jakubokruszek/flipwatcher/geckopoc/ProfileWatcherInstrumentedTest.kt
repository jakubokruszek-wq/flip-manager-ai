package pl.jakubokruszek.flipwatcher.geckopoc
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
@RunWith(AndroidJUnit4::class)
class ProfileWatcherInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private val device="12345678-1234-1234-1234-123456789012"
    @Test fun modernCometMissingHeadProfileRendererCapturesOwnTextGraphicAndOcrPhotoAndFreezesTypedOutbox()=runBlocking {
        val source=WatcherGroup("61563667387467","Dawid Trojanowski","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-modern")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
        context.deleteDatabase("watcher-outbox-v1.db")
        try {
            val saved=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=${source.id}"){true}
            assertTrue(saved.rows.none{it.postId=="999999999999"})
            for(id in listOf("1655103482946823","pfbidAbCdEf0123456789")){
                val row=checkNotNull(saved.rows.find{it.postId==id})
                assertEquals(source.postUrl(id),row.permalink);assertEquals("SELL_PROPERTY",row.intent)
                assertEquals(368000.0,row.price);assertEquals(62.4,row.area)
                assertTrue("Own profile image $id must be actual stored pixels: ${saved.captureStats}; captured=${saved.photos.map{it.postId}}",saved.photos.any{it.postId==id&&it.jpeg.isNotEmpty()})
            }
            val commentPost=checkNotNull(saved.rows.find{it.postId=="1655103482946825"});assertEquals(339000.0,commentPost.price);assertEquals(42.42,commentPost.area);assertEquals("HYDRATION",commentPost.layer);assertTrue(saved.postTexts[commentPost.postId]?.contains("NA SPRZEDAŻ")==true)
            val selected=saved.rows.first{it.postId=="pfbidAbCdEf0123456789"}
            val frozen=WatcherOutbox(context).use{q->q.enqueue(device,source,saved.copy(rows=listOf(selected),photos=saved.photos.filter{it.postId==selected.postId}));checkNotNull(q.next(device,Long.MAX_VALUE))}
            WatcherOutbox(context).use{q->val item=checkNotNull(q.next(device,Long.MAX_VALUE));assertEquals(frozen.body,item.body);assertEquals(frozen.id,item.id)
                val body=org.json.JSONObject(item.body);assertEquals(3,body.getInt("version"));assertEquals("PROFILE",body.getString("sourceType"));assertEquals(source.id,body.getString("groupId"));assertEquals(source.postUrl(selected.postId),body.getJSONObject("row").getString("permalink"))
                assertNotNull(SavedResultCodec.rows(org.json.JSONArray().put(body.getJSONObject("row")),source.id,true,profile=true))
                assertNull(SavedResultCodec.rows(org.json.JSONArray().put(body.getJSONObject("row")),source.id,true))
            }
        }finally{server.close();context.deleteDatabase("watcher-outbox-v1.db")}
    }
    @Test fun exactAuthorAttachmentWithoutAnyPostAnchorCapturesActualPixels()=runBlocking {
        val source=WatcherGroup("61563667387467","Synthetic profile","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-attachments")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
        try{
            val saved=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=${source.id}"){true}
            assertTrue("Full profile reader survives old cap: ${saved.captureStats}",(saved.captureStats["scrollElapsedMs"]?:0) in 89000..90000)
            assertEquals("No timestamp links in fixture",0,saved.captureStats["photoNetworkAnchors"]?:0)
            assertTrue("Exact root attachment must bind without a card",(saved.captureStats["mediaBindingPosts"]?:0)>0)
            assertTrue("Actual own attachment JPEG pixels",saved.photos.any{it.postId=="pfbidAbCdEf0123456789"&&it.jpeg.isNotEmpty()})
            assertEquals(1,saved.rows.size)
        }finally{server.close()}
    }
    @Test fun numericHeadAndVanityTimelineUnitsCaptureActualOwnPhotos()=runBlocking {
        val source=WatcherGroup("61563667387467","Synthetic profile","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-modern")){name->runCatching{
            context.assets.open(name).bufferedReader().use{it.readText()}
                .replace("<head>","<head><meta property=\"al:android:url\" content=\"fb://profile/${source.id}\"><link rel=\"canonical\" href=\"https://www.facebook.com/profile.php?id=${source.id}\">")
                .replace("data-pagelet=\"FeedUnit_","data-pagelet=\"ProfileTimelineFeedUnit_")
                .replace("<article role=\"article\">","<div>").replace("</article>","</div>")
        }.getOrNull()}
        try{
            val saved=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=${source.id}"){true}
            assertTrue("Actual renderer frames",(saved.captureStats["profileRenderedFrames"]?:0)>0)
            assertTrue("Timeline cards must bind",(saved.captureStats["articles"]?:0)>0)
            assertTrue("Own roleless timeline poster must produce actual JPEG pixels",saved.photos.any{it.postId=="1655103482946823"&&it.jpeg.isNotEmpty()})
            assertTrue(saved.rows.none{it.postId=="999999999999"})
        }finally{server.close()}
    }
    @Test fun lazyModernVanityProfileWarmsFeedAndKeepsActualOwnPhotos()=runBlocking {
        val source=WatcherGroup("61563667387467","Dawid Trojanowski","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/dawid.test/" to "desktop-profile-modern-lazy")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}.replace("<link rel=\"canonical\" href=\"https://www.facebook.com/profile.php?id=61563667387467\">", "").replace("<meta property=\"al:android:url\" content=\"fb://profile/61563667387467\">", "").replace("facebook.com/61563667387467/posts/", "facebook.com/dawid.test/posts/")}.getOrNull()}
        try{
            val saved=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/dawid.test/",forceSurfaceRefresh=true){true}
            assertEquals(1,saved.captureStats["profileSurfaceResets"])
            assertTrue((saved.captureStats["profileRenderedFrames"]?:0)>0)
            val id="pfbidAbCdEf0123456789";val row=checkNotNull(saved.rows.find{it.postId==id})
            assertEquals("SELL_PROPERTY",row.intent);assertEquals(368000.0,row.price)
            assertTrue(saved.photos.any{it.postId==id&&it.jpeg.isNotEmpty()})
            assertTrue(saved.rows.none{it.postId=="999999999999"})
        }finally{server.close()}
    }

    @Test fun conflictingProfileIdentityProducesNumericEvidenceAndNoBusinessRows()=runBlocking {
        val source=WatcherGroup("61563667387467","Dawid Trojanowski","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-offers")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}.replace("fb://profile/61563667387467","fb://profile/100008036582269")}.getOrNull()}
        try {
            val failure=try {ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=${source.id}"){true};error("Expected identity rejection")}catch(e:ProfileReadFailure){e}
            assertEquals("PROFILE_IDENTITY_NOT_CONFIRMED",failure.message)
            assertEquals(1,failure.stats["profileIdCurrent"])
            assertEquals(1,failure.stats["profileIdMetaForeign"])
            assertEquals(5,failure.stats["profileIdReason"])
            assertTrue((failure.stats["profileRenderedFrames"]?:0)>0)
            assertFalse(failure.stats.toString().contains("fb://"))
        }finally{server.close()}
    }

    @Test fun missingIndependentProofOnNumericAndVanityProfileReportsStagesWithoutRows()=runBlocking {
        val source=WatcherGroup("61563667387467","Dawid Trojanowski","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-offers","/dawid.test/" to "desktop-profile-offers")){name->runCatching{
            context.assets.open(name).bufferedReader().use{it.readText()}
                .replace("<link rel=\"canonical\" href=\"https://www.facebook.com/profile.php?id=61563667387467\">", "")
                .replace("<meta property=\"al:android:url\" content=\"fb://profile/61563667387467\">", "")
                .replace(Regex(" data-ft='[^']*'"), "")
                .replace("facebook.com/61563667387467/posts/", "facebook.com/dawid.test/posts/")
        }.getOrNull()}
        try {
            for((path,current)in listOf("/profile.php?id=${source.id}" to 1,"/dawid.test/" to 0)){
                val failure=try{ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}$path"){true};error("Expected missing proof")}catch(e:ProfileReadFailure){e}
                assertEquals("PROFILE_IDENTITY_NOT_CONFIRMED",failure.message)
                assertEquals(current,failure.stats["profileIdCurrent"]);assertEquals(4,failure.stats["profileIdReason"])
                assertTrue((failure.stats["profileIdCards"]?:0)>0);assertTrue((failure.stats["profileIdLinks"]?:0)>0)
                assertEquals(0,failure.stats["profileIdAuthorProofs"]);assertEquals(0,failure.stats["profileIdDomAuthors"])
                assertEquals(0,failure.stats["profileIdPasswords"]);assertEquals(0,failure.stats["profileIdDialogs"])
                assertFalse(failure.stats.toString().contains(source.id));assertFalse(failure.stats.toString().contains("facebook.com"))
            }
        }finally{server.close()}
    }

    @Test fun bothNumericProfilesReadExactOwnHydratedTextWithoutDomAnchors()=runBlocking {
        for(owner in listOf("61563667387467","100008036582269")){
            val foreign=if(owner=="61563667387467")"100008036582269" else "61563667387467"
            val source=WatcherGroup(owner,"Fixture owner","PROFILE")
            val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-structured-only")){name->runCatching{
                context.assets.open(name).bufferedReader().use{it.readText()}.replace("111111111111111",owner).replace("222222222222222",foreign)
            }.getOrNull()}
            try {
                val result=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=$owner"){true}
                assertEquals(1,result.rows.size)
                val row=result.rows.single()
                assertEquals("550000000000001",row.postId)
                assertEquals(319000.0,row.price!!,0.01)
                assertEquals(42.0,row.area!!,0.01)
                assertEquals(0,row.photos)
                assertTrue(result.photos.isEmpty())
                assertEquals(0,result.captureStats["profileIdLinks"]?:0)
                assertTrue((result.captureStats["hydration"]?:0)>0)
                assertTrue(result.postTexts.values.single().contains("319000"))
                assertFalse(result.postTexts.values.any{it.contains("419000")})
            }finally{server.close()}
        }
    }

    @Test fun ownTransientScheduledPayloadAddsTheNextOfferWithoutDomAnchors()=runBlocking {
        val owner="61563667387467"
        val source=WatcherGroup(owner,"Fixture owner","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-structured-later")){name->runCatching{
            context.assets.open(name).bufferedReader().use{it.readText()}.replace("111111111111111",owner).replace("222222222222222","100008036582269")
        }.getOrNull()}
        try {
            val result=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=$owner"){true}
            assertEquals(2,result.rows.size)
            val later=checkNotNull(result.rows.find{it.postId=="550000000000003"})
            assertEquals(399000.0,later.price!!,0.01);assertEquals(51.0,later.area!!,0.01)
            assertEquals("HYDRATION",later.layer);assertEquals(0,later.photos)
            assertTrue(result.photos.isEmpty());assertFalse(result.rows.any{it.postId=="550000000000002"})
        }finally{server.close()}
    }

    @Test fun ownGraphqlScrollResponseAddsNextOfferWithoutDomInsertion()=runBlocking {
        val owner="61563667387467"
        val source=WatcherGroup(owner,"Fixture owner","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-network-later","/api/graphql/" to "profile-stream-response")){name->runCatching{
            context.assets.open(name).bufferedReader().use{it.readText()}.replace("111111111111111",owner).replace("222222222222222","100008036582269")
        }.getOrNull()}
        try {
            val result=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=$owner"){true}
            assertEquals(2,result.rows.size)
            val later=checkNotNull(result.rows.find{it.postId=="550000000000003"})
            assertEquals(399000.0,later.price!!,0.01);assertEquals(51.0,later.area!!,0.01)
            assertEquals("NETWORK",later.layer);assertEquals(0,later.photos)
            assertTrue((result.captureStats["network"]?:0)>0)
            assertTrue(result.photos.isEmpty());assertFalse(result.rows.any{it.postId=="550000000000004"})
        }finally{server.close()}
    }

    @Test fun plainOwnSaleGetsLabelledPixelsWhileOffscreenRealPhotoIsRecoveredFirst()=runBlocking {
        val source=WatcherGroup("61563667387467","Synthetic profile","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-preview-recovery")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
        try{
            val saved=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=${source.id}"){true}
            assertTrue((saved.captureStats["scrollElapsedMs"]?:0) in 89000..90000)
            val plain=checkNotNull(saved.photos.find{it.postId=="1655103482946841"})
            val image=checkNotNull(android.graphics.BitmapFactory.decodeByteArray(plain.jpeg,0,plain.jpeg.size))
            try{assertTrue(image.height>=16);val c=image.getPixel(0,image.height-3);assertTrue(android.graphics.Color.red(c)<60&&android.graphics.Color.green(c)<60&&android.graphics.Color.blue(c)<60)}finally{image.recycle()}
            assertTrue(checkNotNull(saved.postTexts[plain.postId]).contains("269000"));assertFalse(checkNotNull(saved.postTexts[plain.postId]).contains("FOREIGN COMMENT"))
            val actual=checkNotNull(saved.photos.find{it.postId=="1655103482946842"})
            val photo=checkNotNull(android.graphics.BitmapFactory.decodeByteArray(actual.jpeg,0,actual.jpeg.size))
            try{val c=photo.getPixel(photo.width/2,photo.height/2);assertTrue("Actual blue fixture pixels, not a text replacement",android.graphics.Color.blue(c)>150&&android.graphics.Color.red(c)<80)}finally{photo.recycle()}
            assertFalse(saved.photos.any{it.postId=="1655103482946843"})
        }finally{server.close()}
    }

}
