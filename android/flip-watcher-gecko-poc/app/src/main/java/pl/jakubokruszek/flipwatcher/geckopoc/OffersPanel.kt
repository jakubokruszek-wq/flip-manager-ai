package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.AlertDialog
import android.text.InputType
import android.widget.EditText
import android.widget.CheckBox
import android.widget.Spinner
import android.widget.ArrayAdapter
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.ImageView
import android.graphics.Bitmap
import java.text.NumberFormat
import java.util.Locale

/** Erase detached view callbacks; the private archive is managed separately from live browser state. */
class OffersPanel(context:Context,private val onOpen:(DesktopRow)->Unit,private val onReport:()->Unit,private val onEnrich:(()->Unit)?=null,private val onOcr:(()->Unit)?=null,private val ocrAvailable:(String)->Boolean={false},private val ocrResult:(String)->DesktopRow?={null},private val onDelete:(()->Unit)?=null,private val onSavedOcr:(()->Unit)?=null,private val savedCrops:()->Int={0},private val onInspect:((DesktopRow)->Unit)?=null,private val onPhotos:(()->Unit)?=null,private val photoAvailable:(String)->Boolean={false}):ScrollView(context){
    private var filter=OfferFilter()
    internal var filterDialog:AlertDialog?=null;private set
    private var toolsExpanded=false
    private val expandedDetails=mutableSetOf<String>()
    private val content=LinearLayout(context).apply{orientation=LinearLayout.VERTICAL;isSaveEnabled=false}
    init{tag="poc.offers";isSaveEnabled=false;isFillViewport=true;setBackgroundColor(WatcherUi.background);addView(content)}
    private fun erase(view:View){
        view.setOnClickListener(null);view.contentDescription=null;view.tag=null
        if(view is TextView)view.text=""
        if(view is ImageView)view.setImageDrawable(null)
        if(view is ViewGroup)for(i in 0 until view.childCount)erase(view.getChildAt(i))
    }
    private fun numberFormat(value:Number?)=value?.let{NumberFormat.getNumberInstance(Locale.forLanguageTag("pl-PL")).apply{maximumFractionDigits=2}.format(it)}?:"—"
    private fun label(value:String,size:Float=16f,muted:Boolean=false,bold:Boolean=false)=WatcherUi.label(context,value,size,muted,bold)
    private fun button(value:String,identity:String?=null,primary:Boolean=false,danger:Boolean=false,action:()->Unit)=Button(context).apply {
        text=value;tag=identity;isSaveEnabled=false;WatcherUi.button(this,primary,danger)
        layoutParams=LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT).apply{topMargin=WatcherUi.dp(context,8)}
        setOnClickListener{action()}
    }
    private fun disclosure(parent:LinearLayout,title:String,identity:String,expanded:Boolean=false,changed:(Boolean)->Unit={}):LinearLayout {
        val body=LinearLayout(context).apply{orientation=LinearLayout.VERTICAL;isSaveEnabled=false;tag="$identity.content";visibility=if(expanded)View.VISIBLE else View.GONE}
        var opened=expanded
        val control=button(if(opened)"$title  −"else"$title  +",identity){ }
        control.contentDescription=if(opened)"$title, rozwinięte"else"$title, zwinięte"
        control.setOnClickListener{
            opened=!opened;body.visibility=if(opened)View.VISIBLE else View.GONE
            control.text=if(opened)"$title  −"else"$title  +"
            control.contentDescription=if(opened)"$title, rozwinięte"else"$title, zwinięte";changed(opened)
        }
        parent.addView(control);parent.addView(body);return body
    }
    fun showRows(rows:List<DesktopRow>,notice:String?=null,thumbnails:(String)->List<Bitmap> = {emptyList()},archived:Boolean=false,postTexts:Map<String,String> = emptyMap()){
        filterDialog?.dismiss();filterDialog=null
        if(rows.isEmpty()){filter=OfferFilter();expandedDetails.clear()}
        expandedDetails.retainAll(rows.map{it.postId}.toSet())
        erase(content);content.removeAllViews()
        content.setPadding(WatcherUi.dp(context,16),WatcherUi.dp(context,16),WatcherUi.dp(context,16),WatcherUi.dp(context,28))
        val visible=rows.filter{filter.matches(it)}
        fun ready(row:DesktopRow)=OfferQuality.reason(row,thumbnails(row.postId).count{!it.isRecycled},postTexts[row.postId])==null
        val offers=visible.filter(::ready)
        content.addView(label("Zachowane oferty",26f,bold=true))
        content.addView(label("${offers.size} ofert • ${visible.size} z ${rows.size} zapisanych postów",14f,muted=true))
        if(archived){
            content.addView(label("Archiwum ręczne • starsze wyniki",14f,bold=true).apply{tag="poc.offers.archive";setTextColor(WatcherUi.gold)})
            content.addView(label("To zapis poprzedniego odczytu, nie aktualny wynik automatu.",13f,muted=true))
        }
        if(notice!=null)content.addView(label(if(archived)notice.replace("Zachowany wynik:","Zapisano:").substringBefore(". Dane historyczne")else notice,14f,muted=true).apply{tag="poc.offers.notice"})
        content.addView(button("Filtry • ${filter.section.label}","poc.offers.filters"){showFilters{showRows(rows,notice,thumbnails,archived,postTexts)}})
        if(filter!=OfferFilter())content.addView(button("Wyczyść filtry","poc.offers.filters.clear"){filter=OfferFilter();showRows(rows,notice,thumbnails,archived,postTexts)})
        if(visible.isEmpty()&&rows.isNotEmpty())content.addView(label("Brak wyników dla tych filtrów. Zmień je lub wyczyść; zapisane posty pozostają.",14f,muted=true))
        content.addView(WatcherUi.space(context,12))
        val tools=disclosure(content,"Narzędzia ofert","poc.offers.tools",toolsExpanded){toolsExpanded=it}
        tools.addView(label("Filtry zmieniają tylko widok. Uzupełnianie i OCR obejmują całą zachowaną listę; sugestie OCR nie zmieniają filtrów.",13f,muted=true))
        val photoCandidates=rows.filter{DesktopSummary.eligible(it)||DesktopPresentation.reviewable(it)}
        if(onPhotos!=null&&photoCandidates.isNotEmpty()){
            val missing=photoCandidates.count{!photoAvailable(it.postId)}
            tools.addView(button("Uzupełnij zdjęcia ofert ($missing)","poc.photos.collect"){onPhotos.invoke()})
            tools.addView(label("Ze zdjęciem: ${photoCandidates.size-missing}/${photoCandidates.size}. Zapis lokalny, OCR osobno.",13f,muted=true))
        }
        if(onSavedOcr!=null)tools.addView(button("OCR zapisanych zdjęć (${savedCrops()})","poc.saved.ocr"){onSavedOcr.invoke()}.apply{isEnabled=savedCrops()>0})
        val reviewCount=rows.count{DesktopPresentation.reviewable(it)}
        if(onEnrich!=null&&reviewCount>0)tools.addView(button("Uzupełnij do sprawdzenia ($reviewCount)","poc.review.enrich"){onEnrich.invoke()})
        if(reviewCount>0)tools.addView(label("Obraz do OCR: ${rows.count{DesktopPresentation.reviewable(it)&&ocrAvailable(it.postId)}}/$reviewCount. Brak obrazu oznacza brak przechwycenia.",13f,muted=true))
        if(!archived&&onOcr!=null&&(reviewCount>0||rows.any{DesktopSummary.eligible(it)&&ocrAvailable(it.postId)}))tools.addView(button(if(reviewCount>0)"OCR + uzupełnij brakujące dane"else"Odczytaj dane ze zdjęć (OCR)","poc.ocr.start"){onOcr.invoke()})
        tools.addView(label("Oferty to potwierdzona sprzedaż z zachowaną treścią lub zdjęciem. Zapisane linki otwierają Facebooka lub przeglądarkę. Kolejny odczyt wymaga aktywnej sesji i zgody.",13f,muted=true))
        tools.addView(button("Raport i powody pozostałych postów","poc.offers.report"){onReport()})
        if(onDelete!=null)tools.addView(button("Usuń lokalną bazę ofert","poc.offers.delete",danger=true){onDelete.invoke()})
        content.addView(WatcherUi.space(context,16))
        fun addOcr(parent:LinearLayout,id:String){ocrResult(id)?.let{r->
            parent.addView(label("OCR • do sprawdzenia",14f,bold=true).apply{tag="poc.ocr.result.$id";setTextColor(WatcherUi.gold)})
            parent.addView(label("${DesktopPresentation.priceLabel(r)} (OCR): ${numberFormat(r.price)} zł • ${numberFormat(r.area)} m² • pokoje: ${r.rooms?:"—"}",15f))
            parent.addView(label(listOfNotNull(r.district,r.neighborhood,r.street).joinToString(" / ").ifEmpty{"Lokalizacja OCR: —"},14f,muted=true))
            parent.addView(label("Dane ze zdjęcia, oddzielone od tekstu posta. Porównaj z obrazem. ${DesktopPresentation.explanation(r)}",13f,muted=true))
        }}
        fun inspect(parent:LinearLayout,row:DesktopRow){if(onInspect!=null)parent.addView(button("Sprawdź zdjęcie tego posta","poc.photo.inspect.${row.postId}"){onInspect.invoke(row)})}
        fun addPictures(parent:LinearLayout,details:LinearLayout,row:DesktopRow,review:Boolean){
            val pictures=thumbnails(row.postId).filter{!it.isRecycled}.take(3)
            if(pictures.isEmpty()){parent.addView(label("Bez lokalnej miniatury",13f,muted=true));return}
            for((index,image)in pictures.withIndex())(if(index==0)parent else details).addView(ImageView(context).apply{
                tag="poc.${if(review)"review"else"offer"}.photo.${row.postId}.$index";isSaveEnabled=false;adjustViewBounds=true;scaleType=ImageView.ScaleType.FIT_CENTER
                contentDescription="${if(review)"Post do sprawdzenia"else"Oferta"}, zdjęcie ${index+1}";setImageBitmap(image)
                layoutParams=LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,WatcherUi.dp(context,190)).apply{topMargin=WatcherUi.dp(context,8);bottomMargin=WatcherUi.dp(context,8)}
            })
        }
        fun card(row:DesktopRow,review:Boolean,index:Int):LinearLayout {
            val container=WatcherUi.column(context).apply{
                tag=if(review)"poc.review.card.${row.postId}"else"poc.offer.card.${row.postId}"
                layoutParams=LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT).apply{bottomMargin=WatcherUi.dp(context,16)}
            }
            container.addView(label(if(review)"Do sprawdzenia"else"Oferta ${index+1}",13f,bold=true).apply{setTextColor(if(review)WatcherUi.muted else WatcherUi.gold)})
            if(review){
                container.addView(label("${DesktopPresentation.priceLabel(row)}: ${numberFormat(row.price)} zł • ${numberFormat(row.area)} m² • pokoje: ${numberFormat(row.rooms)}",19f,bold=true).apply{tag="poc.review.fields.${row.postId}"})
            }else{
                val price=if(row.price==null)"Cena niepodana"else"${DesktopPresentation.priceLabel(row)}:\n${numberFormat(row.price)} zł"
                container.addView(label(price,28f,bold=true).apply{
                    tag="poc.offer.price.${row.postId}";setTextColor(WatcherUi.gold)
                    if(row.price!=null)text=android.text.SpannableString(price).apply{setSpan(android.text.style.RelativeSizeSpan(.48f),0,price.indexOf('\n'),android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)}
                })
                val area=row.area?.let{"${numberFormat(it)} m²"}?:"Metraż niepodany"
                container.addView(label(listOfNotNull(area,row.rooms?.let{"$it pok."}).joinToString("   •   "),17f))
                if(row.price!=null&&row.area!=null&&row.area>0)container.addView(label("${numberFormat(row.price/row.area)} zł/m²",13f,muted=true))
            }
            container.addView(label(listOfNotNull(row.district,row.neighborhood,row.street).joinToString(" • ").ifEmpty{"Lokalizacja niepodana"},15f,muted=true))
            val detailsHost=LinearLayout(context).apply{orientation=LinearLayout.VERTICAL;isSaveEnabled=false}
            val detail=disclosure(detailsHost,"Szczegóły","poc.${if(review)"review"else"offer"}.details.${row.postId}",row.postId in expandedDetails){if(it)expandedDetails.add(row.postId)else expandedDetails.remove(row.postId)}
            addPictures(container,detail,row,review)
            val link=if(review)OfferLinks.validatedReview(row)else OfferLinks.validated(row)
            if(!review||link!=null)container.addView(button(if(review)"Otwórz post do sprawdzenia"else"Otwórz post","poc.${if(review)"review"else"offer"}.open.${row.postId}",primary=!review){onOpen(row)}.apply{isEnabled=link!=null})
            container.addView(detailsHost)
            detail.addView(label(DesktopPresentation.completeness(row),14f,muted=true).apply{if(!review)tag="poc.offer.missing.${row.postId}"})
            if(review)detail.addView(label(DesktopPresentation.explanation(row),14f,muted=true))
            detail.addView(label(DesktopPresentation.source(row),12f,muted=true))
            postTexts[row.postId]?.let{body->detail.addView(label(body,15f).apply{tag="poc.offer.text.${row.postId}"})}
            detail.addView(label(DesktopPresentation.photos(row.photos),13f,muted=true))
            addOcr(detail,row.postId);inspect(detail,row)
            detail.addView(label("ID: ${row.postId}",12f,muted=true))
            detail.addView(label(link?:"Brak bezpiecznego linku",13f).apply{
                tag="poc.${if(review)"review"else"offer"}.link.${row.postId}";setTextColor(WatcherUi.gold);isClickable=link!=null
                if(link!=null)setOnClickListener{onOpen(row)}
            })
            return container
        }
        if(offers.isEmpty())content.addView(label(if(rows.isEmpty())"Nie masz jeszcze zapisanych ofert."else if(visible.any{DesktopPresentation.reviewable(it)})"Posty wymagające oceny znajdziesz poniżej."else"Brak potwierdzonych ofert w tym widoku.",15f,muted=true))
        offers.forEachIndexed{i,row->content.addView(card(row,false,i))}
        val review=visible.filter{!ready(it)&&(DesktopPresentation.reviewable(it)||DesktopSummary.eligible(it))}
        if(review.isNotEmpty()){
            content.addView(label("Do sprawdzenia • ${review.size}",22f,bold=true).apply{tag="poc.offers.review"})
            content.addView(label("Te posty wymagają porównania z treścią na Facebooku.",14f,muted=true))
            review.forEachIndexed{i,row->content.addView(card(row,true,i))}
        }
        val excluded=visible.filter{!DesktopSummary.eligible(it)&&!DesktopPresentation.reviewable(it)}
        if(excluded.isNotEmpty()){
            tools.addView(label("Poza kwalifikacją (${excluded.size})",16f,bold=true))
            for((reason,items)in excluded.groupBy{DesktopPresentation.explanation(it)})tools.addView(label("${items.size} × $reason",13f,muted=true))
        }
        scrollTo(0,0)
    }
    private fun showFilters(refresh:()->Unit){
        val form=LinearLayout(context).apply{orientation=LinearLayout.VERTICAL;isSaveEnabled=false;tag="poc.offers.filters.form";setPadding(WatcherUi.dp(context,20),WatcherUi.dp(context,12),WatcherUi.dp(context,20),WatcherUi.dp(context,20));setBackgroundColor(WatcherUi.surface)}
        form.addView(label("Rodzaj postów",13f,muted=true))
        val section=Spinner(context).apply{
            tag="poc.offers.filters.section";isSaveEnabled=false;minimumHeight=WatcherUi.dp(context,48);background=WatcherUi.panel(context,true)
            adapter=object:ArrayAdapter<String>(context,android.R.layout.simple_spinner_dropdown_item,OfferFilter.Section.values().map{it.label}){
                private fun style(view:View)=view.apply{if(this is TextView){setTextColor(WatcherUi.text);textSize=16f;setBackgroundColor(WatcherUi.raised);setPadding(WatcherUi.dp(context,12),WatcherUi.dp(context,12),WatcherUi.dp(context,12),WatcherUi.dp(context,12))}}
                override fun getView(position:Int,convertView:View?,parent:ViewGroup):View=style(super.getView(position,convertView,parent))
                override fun getDropDownView(position:Int,convertView:View?,parent:ViewGroup):View=style(super.getDropDownView(position,convertView,parent))
            }
            setSelection(filter.section.ordinal)
        };form.addView(section)
        fun field(title:String,value:String,identity:String,numeric:Boolean=true):EditText {
            form.addView(label(title,13f,muted=true))
            return EditText(context).apply{
                tag="poc.offers.filters.$identity";hint=title;isSaveEnabled=false;setSingleLine();setText(value);textSize=16f
                setTextColor(WatcherUi.text);setHintTextColor(WatcherUi.muted);minimumHeight=WatcherUi.dp(context,48);background=WatcherUi.panel(context,true)
                setPadding(WatcherUi.dp(context,12),WatcherUi.dp(context,10),WatcherUi.dp(context,12),WatcherUi.dp(context,10))
                inputType=if(numeric)InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL else InputType.TYPE_CLASS_TEXT
                form.addView(this)
            }
        }
        val minPrice=field("Cena od (zł)",filter.minPrice?.toString().orEmpty(),"minPrice")
        val maxPrice=field("Cena do (zł)",filter.maxPrice?.toString().orEmpty(),"maxPrice")
        val minArea=field("Metraż od (m²)",filter.minArea?.toString().orEmpty(),"minArea")
        val maxArea=field("Metraż do (m²)",filter.maxArea?.toString().orEmpty(),"maxArea")
        val rooms=field("Liczba pokoi",filter.rooms?.toString().orEmpty(),"rooms")
        val location=field("Dzielnica / osiedle / ulica",filter.location,"location",false)
        val unknown=CheckBox(context).apply{
            tag="poc.offers.filters.unknown";text="Uwzględnij brak danych w wybranych kryteriach";isChecked=filter.includeUnknown;isSaveEnabled=false
            setTextColor(WatcherUi.text);textSize=14f;minimumHeight=WatcherUi.dp(context,48);buttonTintList=android.content.res.ColorStateList.valueOf(WatcherUi.gold)
        };form.addView(unknown)
        val scroll=ScrollView(context).apply{isSaveEnabled=false;addView(form)}
        val dialog=AlertDialog.Builder(context).setTitle("Filtry ofert").setView(scroll).setNegativeButton("Anuluj",null).setPositiveButton("Zastosuj",null).create()
        filterDialog=dialog
        dialog.setOnDismissListener{erase(form);if(filterDialog===dialog)filterDialog=null}
        dialog.setOnShowListener{
            dialog.window?.setBackgroundDrawable(WatcherUi.panel(context))
            WatcherUi.button(dialog.getButton(AlertDialog.BUTTON_NEGATIVE))
            WatcherUi.button(dialog.getButton(AlertDialog.BUTTON_POSITIVE),primary=true)
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
                fun read(field:EditText):Double? {
                    val raw=field.text.toString().trim()
                    if(raw.isEmpty())return null
                    val value=raw.replace(',','.').toDoubleOrNull()
                    if(value==null||!value.isFinite()||value<0){field.error="Podaj poprawną nieujemną liczbę";throw IllegalArgumentException()}
                    return value
                }
                try{
                    val lo=read(minPrice);val hi=read(maxPrice);val a=read(minArea);val b=read(maxArea);val r=read(rooms)
                    if(lo!=null&&hi!=null&&lo>hi){maxPrice.error="Cena do musi być ≥ cenie od";return@setOnClickListener}
                    if(a!=null&&b!=null&&a>b){maxArea.error="Metraż do musi być ≥ metrażowi od";return@setOnClickListener}
                    if(r!=null&&(r<1||r>100||r%1.0!=0.0)){rooms.error="Podaj całkowitą liczbę pokoi 1–100";return@setOnClickListener}
                    filter=OfferFilter(lo,hi,a,b,r?.toInt(),location.text.toString().trim(),unknown.isChecked,OfferFilter.Section.values()[section.selectedItemPosition])
                    dialog.dismiss();refresh()
                }catch(_:IllegalArgumentException){/* Keep invalid input visible for correction. */}
            }
        }
        dialog.show()
    }
}
