package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.AlertDialog
import android.graphics.Bitmap
import android.view.ViewGroup
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Displays a local still image; never opens a browser in the scanner process. */
internal object NoticePreviewDialog {
    private var loading=false
    private var activeDialog:AlertDialog?=null
    fun open(activity:ComponentActivity){
        if(loading||activeDialog?.isShowing==true||activity.isDestroyed)return
        loading=true
        activity.lifecycleScope.launch {
        var image:Bitmap?=null
        try {
            withContext(Dispatchers.IO){image=NoticePreview.load(activity)}
            if(!activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)||activity.isFinishing||activity.isDestroyed)return@launch
            val owned=image
            if(owned==null){
                val pending=withContext(Dispatchers.IO){
                    if(NoticePreview.state(activity)==1)true else {NoticePreview.request(activity);false}
                }
                Toast.makeText(activity,if(pending)"Oczekiwanie na obraz przy następnym nierozpoznanym oknie."else"Zlecono jeden obraz. Uruchom lub wznów skan, jeśli nie trwa. Obraz pozostanie tylko na telefonie.",Toast.LENGTH_LONG).show()
                return@launch
            }
            show(activity,owned);image=null
        }catch(e:CancellationException){throw e}
        catch(_:Exception){if(!activity.isFinishing&&!activity.isDestroyed)Toast.makeText(activity,"Nie udało się otworzyć podglądu. Spróbuj ponownie.",Toast.LENGTH_LONG).show()}
        finally{image?.recycle()}
        }.invokeOnCompletion{loading=false}
    }
    private fun show(activity:ComponentActivity,bitmap:Bitmap){
        val metrics=activity.resources.displayMetrics
        val base=(metrics.widthPixels-WatcherUi.dp(activity,64)).coerceAtLeast(256)
        var zoom=1
        val image=ImageView(activity).apply{setImageBitmap(bitmap);scaleType=ImageView.ScaleType.FIT_XY;contentDescription="Obraz blokującego okna Facebooka"}
        fun resize(){image.layoutParams=android.widget.FrameLayout.LayoutParams(base*zoom,(base.toLong()*zoom*bitmap.height/bitmap.width).toInt())}
        val horizontal=HorizontalScrollView(activity).apply{addView(image);isFillViewport=false}
        val vertical=ScrollView(activity).apply{addView(horizontal);isFillViewport=false}
        val root=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(WatcherUi.dp(activity,16),WatcherUi.dp(activity,8),WatcherUi.dp(activity,16),WatcherUi.dp(activity,8))}
        root.addView(TextView(activity).apply{text="Obraz z przeglądarki skanera, zapisany na Twoje żądanie. Pozostaje tylko na telefonie i wygasa po 10 minutach. Powiększ i przewiń, aby odczytać komunikat."})
        val controls=LinearLayout(activity)
        fun control(label:String,step:Int)=Button(activity).apply{text=label;contentDescription=if(step>0)"Powiększ obraz"else"Pomniejsz obraz";WatcherUi.button(this,false,false);setOnClickListener{zoom=(zoom+step).coerceIn(1,3);resize()}}
        controls.addView(control("−",-1));controls.addView(control("+",1));root.addView(controls)
        root.addView(vertical,LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,(metrics.heightPixels*.52).toInt()));resize()
        val dialog=AlertDialog.Builder(activity).setTitle("Okno blokujące skaner").setView(root)
            .setPositiveButton("Zamknij podgląd",null)
            .setNeutralButton("Usuń obraz"){_,_->activity.lifecycleScope.launch(Dispatchers.IO){NoticePreview.clear(activity)}}.create()
        val observer=object:DefaultLifecycleObserver{override fun onStop(owner:LifecycleOwner){dialog.dismiss()}}
        dialog.setOnDismissListener{if(activeDialog===dialog)activeDialog=null;activity.lifecycle.removeObserver(observer);image.setImageDrawable(null);bitmap.recycle()}
        activity.lifecycle.addObserver(observer);dialog.show();activeDialog=dialog
    }
}
