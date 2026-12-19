package pl.jakubokruszek.flipwatcher.geckopoc
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
@RunWith(AndroidJUnit4::class)
class PostPreviewRecoveryInstrumentedTest {
    private val context:Context=ApplicationProvider.getApplicationContext()
    private fun row(id:String)=DesktopRow(id,WatcherGroups.configured.first().postUrl(id),"DOM",430000.0,"EXPLICIT_TOTAL",42.0,2,"Bałuty",null,null,"SELL_PROPERTY",true,1)
    private fun bitmap(width:Int,height:Int,color:Int)=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888).apply{eraseColor(color)}
    @Test fun unmarkedProfileMessagesNeedIndependentOwnBindingAndTallPhotoKeepsRealPixels()=runBlocking {
        val source=WatcherGroup("61563667387467","Synthetic unmarked profile","PROFILE")
        val server=LoopbackFixtureServer(pages=mapOf("/profile.php" to "desktop-profile-unmarked-preview")){name->runCatching{context.assets.open(name).bufferedReader().use{it.readText()}}.getOrNull()}
        try {
            val saved=ProfileWatcherScan(context).runFixture(source,"http://127.0.0.1:${server.port}/profile.php?id=${source.id}"){true}
            assertEquals(0,saved.captureStats["articles"])
            for(id in listOf("1655103482946844","1655103482946846")) {
                val value=checkNotNull(saved.photos.find{it.postId==id}){"Missing own unmarked text preview: $id"}
                val image=checkNotNull(android.graphics.BitmapFactory.decodeByteArray(value.jpeg,0,value.jpeg.size))
                try{
                    assertTrue("Caption height for $id: ${image.width}x${image.height}",image.height>=16)
                    val c=image.getPixel(0,image.height-3)
                    android.util.Log.i("GeckoPocTest","Unmarked preview $id ${image.width}x${image.height} footer=$c stats=${saved.captureStats}")
                    assertTrue("Expected caption for $id; ${image.width}x${image.height}, footer=$c",android.graphics.Color.red(c)<60&&android.graphics.Color.green(c)<60&&android.graphics.Color.blue(c)<60)
                }finally{image.recycle()}
                assertFalse(checkNotNull(saved.postTexts[id]).contains("FOREIGN COMMENT"))
            }
            val actual=checkNotNull(saved.photos.find{it.postId=="1655103482946845"})
            val image=checkNotNull(android.graphics.BitmapFactory.decodeByteArray(actual.jpeg,0,actual.jpeg.size))
            try{val c=image.getPixel(image.width/2,image.height/2);assertTrue(android.graphics.Color.blue(c)>150&&android.graphics.Color.red(c)<80)}finally{image.recycle()}
            assertFalse("Unbound matching text must not grant pixels",saved.photos.any{it.postId=="1655103482946847"})
            assertTrue((saved.captureStats["textRecognized"]?:0)>=2)
        }finally{server.close()}
    }
    @Test fun laterRealPhotoBecomesFirstUploadBeforeAnEarlierTextPreview()=runBlocking {
        val row=row("550000000000142");val preview=bitmap(192,144,Color.WHITE);val photo=bitmap(192,144,Color.BLUE)
        val images=DesktopThumbnails(50)
        try {
            check(images.put(row.postId,0,preview,textPoster=true));check(images.put(row.postId,1,photo))
            val result=BackgroundPhotoEncoding.encode(listOf(row),images)
            assertEquals(2,result.size);assertEquals(listOf(0,1),result.map{it.slot})
            assertArrayEquals(ResultArchive.photo(row.postId,0,false,photo).jpeg,result[0].jpeg)
            assertArrayEquals(ResultArchive.photo(row.postId,1,false,preview).jpeg,result[1].jpeg)
            val replacement=DesktopThumbnails(50)
            try{assertTrue(replacement.replacePostFrom(row.postId,images));val copied=BackgroundPhotoEncoding.encode(listOf(row),replacement);assertArrayEquals(result[0].jpeg,copied[0].jpeg)}finally{replacement.clear()}
        }finally{images.clear()}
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
