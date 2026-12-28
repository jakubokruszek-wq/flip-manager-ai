package pl.jakubokruszek.flipwatcher.geckopoc
import android.content.*
import android.graphics.*
import android.net.Uri
import android.os.Bundle
import kotlinx.coroutines.*

// Fixed synthetic image only. No caller-supplied pixels or URLs.
class ScannerOcrFixture:ContentProvider(){
 override fun onCreate()=true
 override fun call(method:String,arg:String?,extras:Bundle?):Bundle{
  require(method=="fixture" && android.os.Binder.getCallingUid()==android.os.Process.myUid())
  val bitmap=Bitmap.createBitmap(745,745,Bitmap.Config.ARGB_8888)
  val canvas=Canvas(bitmap)
  canvas.drawColor(Color.rgb(45,69,55))
  val pen=Paint(Paint.ANTI_ALIAS_FLAG).apply{color=Color.WHITE;textSize=47f;typeface=Typeface.DEFAULT_BOLD}
  canvas.drawText("SPRZEDAM: Mieszkanie",40f,95f,pen)
  canvas.drawText("2-pokojowe do remontu",40f,168f,pen)
  canvas.drawText("37 m²",245f,510f,pen)
  canvas.drawText("CENA: 249 000 zł",140f,590f,pen)
  canvas.drawText("Łódź-Bałuty",180f,675f,pen)
  val text=runBlocking{withTimeout(20000){LocalOcr.readOwned(bitmap)}}
  return Bundle().apply{
   putBoolean("scanner",WatcherProcess.scanner)
   putBoolean("price",text.filter{it.isDigit()}.contains("249000"))
   putBoolean("area",text.contains("37"))
   putBoolean("sale",text.contains("sprzedam",true))
  }
 }
 override fun query(uri:Uri,projection:Array<out String>?,selection:String?,selectionArgs:Array<out String>?,sortOrder:String?):android.database.Cursor?=null
 override fun getType(uri:Uri):String?=null
 override fun insert(uri:Uri,values:ContentValues?):Uri?=null
 override fun delete(uri:Uri,selection:String?,selectionArgs:Array<out String>?)=0
 override fun update(uri:Uri,values:ContentValues?,selection:String?,selectionArgs:Array<out String>?)=0
}