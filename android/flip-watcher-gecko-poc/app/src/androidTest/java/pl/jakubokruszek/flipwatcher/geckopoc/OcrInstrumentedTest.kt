package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.widget.Button
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OcrInstrumentedTest{
 @org.junit.Before fun clearSavedBefore(){ArchiveTestSupport.clear(androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().targetContext)}
 @org.junit.After fun clearSavedAfter(){ArchiveTestSupport.clear(androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().targetContext)}
 @Test fun scannerProcessReadsPoster(){
  val ctx=androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().targetContext
  val out=checkNotNull(ctx.contentResolver.call(android.net.Uri.parse("content://"+ctx.packageName+".ocr-test"),"fixture",null,null))
  assertTrue(out.getBoolean("scanner"))
  assertTrue(out.getBoolean("price"))
  assertTrue(out.getBoolean("area"))
  assertTrue(out.getBoolean("sale"))
 }
 @Test fun brightPosterRetryProjectsPriceAreaAndRooms()=runBlocking {
  withTimeout(40000){
   ActivityScenario.launch(GeckoTestHostActivity::class.java).use{scenario->
    lateinit var activity:GeckoTestHostActivity
    scenario.onActivity{activity=it}
    withContext(Dispatchers.Main){
     GeckoHost.collectorExtension(activity)
     assertTrue(GeckoHost.background.awaitPort(15000))
     val source=Bitmap.createBitmap(800,650,Bitmap.Config.ARGB_8888)
     try{
      val canvas=Canvas(source)
      canvas.drawColor(Color.rgb(45,65,41))
      val paint=Paint(Paint.ANTI_ALIAS_FLAG).apply{color=Color.WHITE;textSize=46f;typeface=android.graphics.Typeface.DEFAULT_BOLD}
      listOf("SPRZEDAM: Mieszkanie","2-pokojowe do remontu","37 m2","CENA: 249 000 zl","Łódź-Bałuty").forEachIndexed{i,line->canvas.drawText(line,25f,80f+i*125f,paint)}
      val text=LocalOcr.readOwned(LocalOcr.posterCopy(source))
      assertFalse(source.isRecycled)
      val result=GeckoHost.background.ocrFields(row().postId,listOf(text),true)
      assertEquals(text,249000.0,result?.price)
      assertEquals(text,37.0,result?.area)
      assertEquals(text,2,result?.rooms)
     }finally{source.recycle()}
    }
   }
  }
 }
 @Test fun consumedLargeCropsCanBeReleasedWithoutRecyclingVisibleThumbnails(){
  val store=DesktopThumbnails();val thumbnail=Bitmap.createBitmap(100,100,Bitmap.Config.ARGB_8888);val crop=Bitmap.createBitmap(800,400,Bitmap.Config.ARGB_8888)
  try{assertTrue(store.put("550000000000091",0,thumbnail,crop));assertTrue(store.ocrBytes>0);store.clearOcr();assertEquals(0,store.ocrBytes);assertTrue(crop.isRecycled);assertFalse(thumbnail.isRecycled);assertSame(thumbnail,store.rows("550000000000091").single());store.clearOcr()}
  finally{store.clear()}
 }
 private fun row()=DesktopRow("550000000000081","https://www.facebook.com/groups/${PocPolicy.APPROVED_GROUP_ID}/posts/550000000000081/","DOM",null,"NONE",null,null,null,null,null,"UNKNOWN",false,0,"NO_TEXT")
 private fun image():Bitmap=Bitmap.createBitmap(1000,500,Bitmap.Config.ARGB_8888).also{b->
  val canvas=Canvas(b);canvas.drawColor(Color.WHITE);val paint=Paint(Paint.ANTI_ALIAS_FLAG).apply{color=Color.BLACK;textSize=62f;typeface=android.graphics.Typeface.create("sans-serif",android.graphics.Typeface.BOLD)}
  canvas.drawText("Sprzedam mieszkanie",30f,90f,paint);canvas.drawText("45,8 m2",30f,200f,paint);canvas.drawText("260 000 zl",30f,310f,paint);canvas.drawText("2 pokoje",30f,420f,paint)
 }
 @Test fun bundledLatinModelReadsPixelsAndBackgroundProjectsSelectedFieldsWithoutUploading()=runBlocking{
  withTimeout(40000){
   ActivityScenario.launch(GeckoTestHostActivity::class.java).use{scenario->var host:GeckoTestHostActivity?=null;scenario.onActivity{host=it}
    withContext(Dispatchers.Main){
     if(androidx.test.platform.app.InstrumentationRegistry.getArguments().getString("offlineOcr")=="1"){
      val cm=host!!.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      withTimeout(10000){while(cm.allNetworks.any{cm.getNetworkCapabilities(it)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)==true})delay(100)}
      assertFalse(cm.allNetworks.any{cm.getNetworkCapabilities(it)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)==true})
     }
     val visual=LocalInterior()
     val sample=image()
     try{
         visual.analyze(listOf("a","a","b"),{listOf(sample)},{true},android.os.SystemClock.elapsedRealtime()+15000)
         assertEquals(2,visual.checked)
         assertTrue(!sample.isRecycled)
     }finally{sample.recycle()}
     val bitmap=image();val text=LocalOcr.readOwned(bitmap);assertTrue(bitmap.isRecycled);assertTrue(text.contains("260"));assertTrue(text.contains("45"))
     GeckoHost.collectorExtension(host!!);assertTrue(GeckoHost.background.awaitPort(15000))
     assertNull(GeckoHost.background.ocrFields(row().postId,listOf(text)))
     val projected=GeckoHost.background.ocrFields(row().postId,listOf(text),true)
     val synthetic="Generated fixture OCR: "+text+" / fields="+projected
     assertNotNull(synthetic,projected);assertNotNull(synthetic,projected!!.price);assertNotNull(synthetic,projected.area)
     assertEquals(synthetic,260000.0,projected.price!!,0.0);assertEquals(synthetic,45.8,projected.area!!,0.0);assertEquals(synthetic,2,projected.rooms)
     assertFalse(OcrSummary("DONE",1,1,1,1,0).encode().contains(text))
    }
   }
  }
 }
 @Test fun newPostFirstCropReplacesExtraCropBeforeLosingOcrCoverage(){
  val store=DesktopThumbnails()
  try{
   for(i in 1..10)for(slot in 0..1)assertTrue(store.put((550000000000080+i).toString(),slot,Bitmap.createBitmap(10,10,Bitmap.Config.ARGB_8888),Bitmap.createBitmap(20,20,Bitmap.Config.ARGB_8888)))
   val first=store.ocrRows("550000000000081").first()
   assertTrue(store.put("550000000000099",0,Bitmap.createBitmap(10,10,Bitmap.Config.ARGB_8888),Bitmap.createBitmap(20,20,Bitmap.Config.ARGB_8888)))
   assertEquals(1,store.ocrRows("550000000000099").size);assertFalse(first.isRecycled)
   assertEquals(20,(1..10).sumOf{store.ocrRows((550000000000080+it).toString()).size}+store.ocrRows("550000000000099").size)
  }finally{store.clear()}
 }
 @Test fun cacheIsBoundedSeparateAndErasedAlongWithPreview(){
  val store=DesktopThumbnails();val held=mutableListOf<Bitmap>()
  for(i in 1..9){val o=Bitmap.createBitmap(1024,1024,Bitmap.Config.ARGB_8888);held.add(o);assertTrue(store.put((550000000000080+i).toString(),0,Bitmap.createBitmap(100,100,Bitmap.Config.ARGB_8888),o))}
  assertTrue(store.ocrBytes<=24*1024*1024);assertTrue(held.count{it.isRecycled}>=3)
  store.retain(setOf("550000000000081"));assertEquals(1,store.count);assertEquals(1,store.ocrRows("550000000000081").size);store.clear();assertEquals(0,store.ocrBytes);assertTrue(held.all{it.isRecycled})
 }
 @Test fun ocrSuggestionIsLabelledAndNeverMutatesAcceptedRowOrSurvivesErasedUi(){
  ActivityScenario.launch(GeckoTestHostActivity::class.java).use{scenario->scenario.onActivity{a->
   val original=row();val projected=original.copy(price=260000.0,priceSource="EXPLICIT_TOTAL",area=45.8,rooms=2,intent="SELL_PROPERTY",usable=true,qualification="CANDIDATE");var calls=0
   val panel=OffersPanel(a,{},{},onOcr={calls++},ocrAvailable={true},ocrResult={projected});panel.showRows(listOf(original));val start=panel.findViewWithTag<Button>("poc.ocr.start");assertNotNull(start);start.performClick();assertEquals(1,calls)
   assertNotNull(panel.findViewWithTag<android.view.View>("poc.ocr.result.${original.postId}"));assertNull(original.price);assertFalse(DesktopSummary.eligible(original))
   panel.showRows(emptyList());assertNull(start.tag);start.performClick();assertEquals(1,calls);assertNull(panel.findViewWithTag<android.view.View>("poc.ocr.result.${original.postId}"))
  }}
 }
 @Test fun unresolvedRowsCanStartOpenedPostOcrWithoutFeedCrops(){
  ActivityScenario.launch(GeckoTestHostActivity::class.java).use{scenario->scenario.onActivity{a->
   var calls=0;val panel=OffersPanel(a,{},{},onOcr={calls++},ocrAvailable={false})
   panel.showRows(listOf(row()));val start=panel.findViewWithTag<Button>("poc.ocr.start")
   assertNotNull(start);assertTrue(start.text.contains("brakujące dane"));start.performClick();assertEquals(1,calls)
   panel.showRows(emptyList());start.performClick();assertEquals(1,calls)
  }}
 }
 @Test fun manualReviewRowKeepsBoundOcrPixelsUntilPauseWithoutStartingRecognition(){
  val context=androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().targetContext
  val prefs=context.getSharedPreferences("desktop_trial_summary_v1",Context.MODE_PRIVATE);val saved=prefs.getString("last",null)
  val crop=image();val thumbnail=Bitmap.createBitmap(100,100,Bitmap.Config.ARGB_8888)
  try{ActivityScenario.launch(PocActivity::class.java).use{scenario->
   scenario.onActivity{a->
    assertTrue(a.desktopThumbnails.put(row().postId,0,thumbnail,crop))
    val stats=DesktopProtocol.emptyStats().toMutableMap().apply{put("candidates",1);put("verified",1)}
    a.publishDesktop(DesktopSummary.create("DONE",1,DesktopReply("OK","DONE",listOf(row()),stats)),listOf(row()))
    assertEquals(1,a.desktopThumbnails.ocrRows(row().postId).size);assertFalse(crop.isRecycled)
    assertNotNull(a.findViewById<android.view.ViewGroup>(android.R.id.content).findViewWithTag<Button>("poc.ocr.start"))
   }
   scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);assertTrue(crop.isRecycled);assertTrue(thumbnail.isRecycled)
   scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
   scenario.onActivity{a->assertTrue(a.desktopThumbnails.ocrRows(row().postId).isEmpty())}
  }}finally{if(!crop.isRecycled)crop.recycle();if(!thumbnail.isRecycled)thumbnail.recycle();if(saved==null)prefs.edit().remove("last").commit() else prefs.edit().putString("last",saved).commit()}
 }

}
