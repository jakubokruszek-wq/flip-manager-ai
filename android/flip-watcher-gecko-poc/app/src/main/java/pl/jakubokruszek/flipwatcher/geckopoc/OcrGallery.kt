package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.AlertDialog
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.widget.*
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.*
import org.json.JSONObject

internal object OcrGallery {
    fun keep(db:WatcherOutbox,group:WatcherGroup,row:DesktopRow,crop:Bitmap,text:Boolean,error:String?=null){
        val b=if(crop.width<=192&&crop.height<=144)Bitmap.createScaledBitmap(crop,crop.width*3,crop.height*3,true)else crop
        try{
            val jpg=ResultArchive.photo(row.postId,0,true,b).jpeg
            if(jpg.size>580000)return
            db.keepPreview(group.id,row.postId,JSONObject().put("name",group.name).put("text",text).put("error",error)
                .put("jpeg",Base64.encodeToString(jpg,Base64.NO_WRAP)))
        }finally{if(b!==crop)b.recycle()}
    }

    fun show(ctx:Context,owner:LifecycleOwner){
        val body=WatcherUi.column(ctx)
        val info=WatcherUi.label(ctx,"Wczytywanie…",15f)
        val image=ImageView(ctx).apply{adjustViewBounds=true;scaleType=ImageView.ScaleType.FIT_CENTER;contentDescription="Pierwszy wycinek OCR"}
        val panel=LinearLayout(ctx).apply{orientation=LinearLayout.HORIZONTAL}
        val prev=Button(ctx).apply{text="Wstecz";WatcherUi.button(this)}
        val next=Button(ctx).apply{text="Dalej";WatcherUi.button(this)}
        panel.addView(prev,LinearLayout.LayoutParams(0,-2,1f));panel.addView(next,LinearLayout.LayoutParams(0,-2,1f))
        val open=Button(ctx).apply{text="Otwórz post na Facebooku";WatcherUi.button(this)}
        body.addView(info);body.addView(panel);body.addView(open);body.addView(image,LinearLayout.LayoutParams(-1,-2))
        body.addView(WatcherUi.label(ctx,"Pierwsza próba OCR • kopia JPEG. Tylko na telefonie, do 100 zdjęć. Wpisy starsze niż doba są usuwane przy zapisie lub otwarciu galerii.",13f,muted=true))
        val dialog=AlertDialog.Builder(ctx).setTitle("Zdjęcia bez rozpoznanej oferty")
            .setView(ScrollView(ctx).apply{addView(body)}).setPositiveButton("Zamknij",null)
            .setNegativeButton("Wyczyść galerię",null).show()
        val clear=dialog.getButton(AlertDialog.BUTTON_NEGATIVE)
        var page=0
        var keys=listOf<Pair<String,Long>>()
        var task:Job?=null
        fun load(position:Int,reset:Boolean=false){
            task?.cancel()
            open.isEnabled=false;open.setOnClickListener(null)
            prev.isEnabled=false;next.isEnabled=false;clear.isEnabled=false
            image.setImageDrawable(null);info.text="Wczytywanie…"
            task=owner.lifecycleScope.launch{
                try{
                    if(reset)keys=withContext(Dispatchers.IO){WatcherOutbox(ctx).use{it.previewKeys()}}
                    if(keys.isEmpty()){info.text="Brak zdjęć. Galeria zbiera wycinki z nowych skanów grup.";return@launch}
                    page=position.coerceIn(0,keys.lastIndex)
                    val (id,time)=keys[page]
                    val (data,bitmap)=withContext(Dispatchers.IO){
                        val json=WatcherOutbox(ctx).use{checkNotNull(it.preview(id))}
                        val bytes=Base64.decode(json.getString("jpeg"),Base64.NO_WRAP)
                        json to checkNotNull(BitmapFactory.decodeByteArray(bytes,0,bytes.size))
                    }
                    val date=java.text.SimpleDateFormat("dd.MM HH:mm",java.util.Locale.getDefault()).format(java.util.Date(time))
                    val status=if(data.getBoolean("text"))"Odczytano tekst bez potwierdzenia sprzedaży" else when(data.optString("error")){
                        "Init"->"Nie udało się uruchomić OCR"
                        "Busy"->"OCR zajęty poprzednim obrazem"
                        "Timeout"->"Upłynął czas oczekiwania na OCR"
                        "Error"->"Błąd przetwarzania obrazu"
                        else->"OCR nie zwrócił tekstu"
                    }
                    info.text="${page+1} / ${keys.size}  ·  $date\n${data.getString("name")}\nPost ${id.substringAfterLast('/')}\n$status  ·  ${bitmap.width} × ${bitmap.height}"
                    image.setImageBitmap(bitmap)
                    val match=Regex("gallery/([A-Za-z0-9._-]{1,150})/([0-9]{1,30})").matchEntire(id)
                    if(match!=null&&match.groupValues[1] !in listOf(".","..")){
                        val url="https://www.facebook.com/groups/${match.groupValues[1]}/posts/${match.groupValues[2]}/"
                        open.setOnClickListener{
                            try{ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse(url)))}
                            catch(_:Exception){android.widget.Toast.makeText(ctx,"Nie udało się otworzyć posta.",android.widget.Toast.LENGTH_SHORT).show()}
                        }
                        open.isEnabled=true
                    }
                }catch(e:CancellationException){throw e}
                catch(_:Exception){info.text="Nie udało się otworzyć podglądu."}
                finally{if(isActive){prev.isEnabled=page>0;next.isEnabled=page<keys.lastIndex;clear.isEnabled=keys.isNotEmpty()}}
            }
        }
        prev.setOnClickListener{load(page-1)};next.setOnClickListener{load(page+1)}
        clear.setOnClickListener{
            AlertDialog.Builder(ctx).setMessage("Usunąć wszystkie lokalne podglądy OCR? Oferty pozostaną zapisane.")
                .setNegativeButton("Anuluj",null).setPositiveButton("Usuń"){_,_->
                    dialog.dismiss()
                    owner.lifecycleScope.launch{
                        val ok=withContext(Dispatchers.IO){runCatching{WatcherOutbox(ctx).use{it.clearPreviews()}}.isSuccess}
                        Toast.makeText(ctx,if(ok)"Galeria wyczyszczona" else "Usuwanie nie powiodło się",Toast.LENGTH_SHORT).show()
                    }
                }.show()
        }
        dialog.setOnDismissListener{task?.cancel();image.setImageDrawable(null)}
        load(0,true)
    }
}
