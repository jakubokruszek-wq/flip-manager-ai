package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView

/** Presentation of durable scan state. No browser, preferences or queue writes. */
internal class WatcherHomePanel(context:Context,onStart:()->Unit,onStop:()->Unit,onProgress:()->Unit,onSchedule:()->Unit,onConnection:()->Unit,onLogin:()->Unit={}):ScrollView(context){
    private val body=LinearLayout(context).apply{orientation=LinearLayout.VERTICAL;setPadding(d(20),d(20),d(20),d(28))}
    private fun d(n:Int)=WatcherUi.dp(context,n)
    private fun add(parent:LinearLayout,v:View,gap:Int=10){parent.addView(v,LinearLayout.LayoutParams(-1,-2).apply{topMargin=d(gap)})}
    private fun action(title:String,id:String,primary:Boolean=false,clicked:()->Unit)=Button(context).apply{text=title;tag=id;WatcherUi.button(this,primary);setOnClickListener{clicked()}}
    private val badge=WatcherUi.label(context,"",13f,bold=true)
    private val phase=WatcherUi.label(context,"Odczytywanie stanu…",24f,bold=true).apply{tag="workspace.phase"}
    private val counts=WatcherUi.label(context,"",16f)
    private val progress=ProgressBar(context,null,android.R.attr.progressBarStyleHorizontal).apply{progressTintList=android.content.res.ColorStateList.valueOf(WatcherUi.gold)}
    private val start=action("Skanuj w tle","workspace.scan.start",true,onStart)
    private val stop=action("Zatrzymaj skan","workspace.scan.stop",false,onStop).apply{WatcherUi.button(this,danger=true)}
    private val hours=WatcherUi.label(context,"",16f,bold=true).apply{tag="workspace.schedule"}
    private val next=WatcherUi.label(context,"",14f,muted=true)
    private val connection=WatcherUi.label(context,"",16f,bold=true).apply{tag="workspace.connection"}
    init{
        tag="workspace.home";isFillViewport=true;setBackgroundColor(WatcherUi.background);addView(body)
        add(body,WatcherUi.label(context,"Centrum skanowania",28f,bold=true),0)
        add(body,WatcherUi.label(context,"Oferty z Facebooka w jednym miejscu",14f,muted=true),2)
        val scan=WatcherUi.column(context,18,true);add(scan,badge,0);add(scan,phase,8);add(scan,progress);add(scan,counts)
        add(scan,start,16);add(scan,stop,8);add(scan,action("Zobacz postęp i wyniki","workspace.progress",false,onProgress),8)
        add(scan,action("Zaloguj ponownie do Facebooka","workspace.facebook.login",false,onLogin),8)
        add(scan,action("Zdjęcia bez rozpoznanej oferty","workspace.ocr.gallery"){(context as? androidx.lifecycle.LifecycleOwner)?.let{OcrGallery.show(context,it)}},8)
        add(scan,WatcherUi.label(context,"Skan działa w tle. Po uruchomieniu Watcher przejdzie na pulpit telefonu.",13f,muted=true),10);add(body,scan,20)
        val plan=WatcherUi.column(context);add(plan,WatcherUi.label(context,"Harmonogram",18f,bold=true),0);add(plan,hours,8);add(plan,next,4);add(plan,action("Zmień liczbę i godziny skanów","workspace.schedule.edit",false,onSchedule));add(body,plan,14)
        val manager=WatcherUi.column(context);add(manager,WatcherUi.label(context,"Połączenie z Managerem",18f,bold=true),0);add(manager,connection,8);add(manager,action("Połącz lub synchronizuj","workspace.connect",false,onConnection));add(body,manager,14)
    }
    fun update(state:ScanState,enabled:Boolean,plan:String,nextTime:String,paired:Boolean){
        badge.text=if(enabled)"● AUTOMAT WŁĄCZONY"else"● AUTOMAT WYŁĄCZONY";badge.setTextColor(if(enabled)WatcherUi.good else WatcherUi.muted)
        phase.text=ScanStatusText.title(state,enabled,System.currentTimeMillis(),null)
        counts.text=if(state.total>0)"Źródła ${state.done}/${state.total}\nPosty ${state.posts}   ·   Zdjęcia ${state.photos}   ·   Wysłane ${state.uploads}"else"Wyniki pojawią się po rozpoczęciu skanu."
        progress.visibility=if(state.total>0)View.VISIBLE else View.GONE;progress.max=state.total.coerceAtLeast(1);progress.progress=state.done.coerceIn(0,progress.max)
        val pending=state.active||state.phase in setOf("QUEUED","WAITING_UI","RETRY")
        start.text=if(!paired)"Połącz z Managerem"else if(!enabled)"Włącz automat"else if(pending)"Kontynuuj w tle"else"Rozpocznij skan w tle"
        stop.visibility=if(pending)View.VISIBLE else View.GONE
        hours.text=plan;next.text=if(enabled)"Następny termin: $nextTime"else"Harmonogram zacznie działać po włączeniu automatu."
        connection.text=if(paired)"● Urządzenie sparowane"else"Urządzenie nie jest połączone";connection.setTextColor(if(paired)WatcherUi.good else WatcherUi.muted)
    }
}
