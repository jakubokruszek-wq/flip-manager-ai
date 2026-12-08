package pl.jakubokruszek.flipwatcher.geckopoc

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Read-only for scheduled scans; the visible window hosts an explicitly requested manual scan. */
class ScanStatusActivity:ComponentActivity(){
    private lateinit var status:TextView
    private lateinit var phase:TextView
    private lateinit var currentSource:TextView
    private lateinit var guidance:TextView
    private lateinit var nextScan:TextView
    private lateinit var progress:ProgressBar
    private lateinit var technicalReport:TextView
    private lateinit var journal:TextView
    private lateinit var sources:TextView
    private lateinit var sourceContent:LinearLayout
    private lateinit var advancedContent:LinearLayout
    private var sourcesExpanded=false
    private var journalExpanded=false
    private var refresh:Job?=null
    private data class Snapshot(val state:ScanState,val report:String,val sources:String?,val journal:String?)
    private fun column()=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
    private fun LinearLayout.addSpaced(view:View,top:Int=12){addView(view,LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT).apply{topMargin=WatcherUi.dp(this@ScanStatusActivity,top)})}
    private fun action(label:String,viewTag:String?=null,primary:Boolean=false,danger:Boolean=false,clicked:()->Unit)=Button(this).apply{
        text=label;tag=viewTag;WatcherUi.button(this,primary,danger);setOnClickListener{clicked()}
    }
    override fun onCreate(savedInstanceState:Bundle?){
        super.onCreate(savedInstanceState)
        sourcesExpanded=savedInstanceState?.getBoolean("sourcesExpanded")?:false
        journalExpanded=savedInstanceState?.getBoolean("journalExpanded")?:false
        window.statusBarColor=WatcherUi.background
        window.navigationBarColor=WatcherUi.background
        val body=column().apply{setPadding(WatcherUi.dp(this@ScanStatusActivity,20),WatcherUi.dp(this@ScanStatusActivity,16),WatcherUi.dp(this@ScanStatusActivity,20),WatcherUi.dp(this@ScanStatusActivity,24))}
        body.addView(action("‹ Wróć do aplikacji","scan.back"){finish()})
        body.addSpaced(WatcherUi.label(this,"Postęp skanu",28f,bold=true),20)
        body.addSpaced(WatcherUi.label(this,"Bieżący odczyt i zapisane wyniki",14f,muted=true),4)
        val summary=column().apply{background=WatcherUi.panel(this@ScanStatusActivity,true);setPadding(WatcherUi.dp(this@ScanStatusActivity,18),WatcherUi.dp(this@ScanStatusActivity,18),WatcherUi.dp(this@ScanStatusActivity,18),WatcherUi.dp(this@ScanStatusActivity,18));tag="scan.summary.card"}
        phase=WatcherUi.label(this,"Odczytywanie stanu…",20f,bold=true).apply{tag="scan.live.phase";setTextColor(WatcherUi.gold)}
        summary.addView(phase)
        progress=ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal).apply{tag="scan.live.progress";isIndeterminate=true;progressTintList=android.content.res.ColorStateList.valueOf(WatcherUi.gold);indeterminateTintList=android.content.res.ColorStateList.valueOf(WatcherUi.gold)}
        summary.addSpaced(progress,14)
        status=WatcherUi.label(this,"",14f).apply{tag="scan.live.status";setTextIsSelectable(true);setLineSpacing(WatcherUi.dp(this@ScanStatusActivity,4).toFloat(),1f)}
        summary.addSpaced(status,12)
        currentSource=WatcherUi.label(this,"",14f,muted=true).apply{tag="scan.live.current.source";maxLines=2;ellipsize=android.text.TextUtils.TruncateAt.END;visibility=View.GONE}
        summary.addSpaced(currentSource,10)
        guidance=WatcherUi.label(this,"",14f,muted=true).apply{tag="scan.live.guidance";visibility=View.GONE}
        summary.addSpaced(guidance,10)
        nextScan=WatcherUi.label(this,"",13f,muted=true).apply{tag="scan.live.next";visibility=View.GONE}
        summary.addSpaced(nextScan,10)
        body.addSpaced(summary,20)
        body.addSpaced(action("Wznów tę samą próbę","scan.resume",primary=true){
            runCatching{val state=WatcherScanStatus.read(this@ScanStatusActivity);check(state.phase!="STOPPED"){"SCAN_USER_STOPPED"};check(!(state.phase in setOf("DONE","PARTIAL")&&state.total>0&&state.done>=state.total)){"SCAN_ALREADY_FINISHED"};ManualForegroundScan.prepare(this@ScanStatusActivity);activateManualScan()}
                .onSuccess{android.widget.Toast.makeText(this@ScanStatusActivity,"Zlecono wznowienie z zachowaniem postępu.",android.widget.Toast.LENGTH_SHORT).show()}
                .onFailure{error->android.widget.Toast.makeText(this@ScanStatusActivity,if(error.message=="SCAN_USER_STOPPED")"Skan został zatrzymany. Wybierz Nowy skan od pierwszej grupy."else if(error.message=="SCAN_ALREADY_FINISHED")"Ta próba jest zakończona. Nowy odczyt uruchom przez Nowy skan od pierwszej grupy."else"Nie zlecono wznowienia. Sprawdź, czy automat jest włączony.",android.widget.Toast.LENGTH_LONG).show()}
        },16)
        body.addSpaced(action("Zatrzymaj bieżący skan","scan.stop",danger=true){
            runCatching{ScanUserControl.stop(this@ScanStatusActivity)}
                .onSuccess{android.widget.Toast.makeText(this@ScanStatusActivity,"Zatrzymano skan. Zapisane dane i kolejne terminy pozostają zachowane.",android.widget.Toast.LENGTH_LONG).show()}
                .onFailure{android.widget.Toast.makeText(this@ScanStatusActivity,"Nie udało się zapisać zatrzymania. Spróbuj ponownie.",android.widget.Toast.LENGTH_LONG).show()}
        },8)
        body.addSpaced(action("Nowy skan od pierwszej grupy","scan.restart.zero"){
            runCatching{ManualForegroundScan.prepare(this@ScanStatusActivity,restart=true);activateManualScan()}
                .onSuccess{android.widget.Toast.makeText(this@ScanStatusActivity,"Zlecono nowy skan od pierwszej grupy. Pozostaw otwarty ekran postępu. Zapisane oferty pozostają zachowane.",android.widget.Toast.LENGTH_LONG).show()}
                .onFailure{android.widget.Toast.makeText(this@ScanStatusActivity,if(it.message=="AUTOMATION_DISABLED")"Włącz automat przed rozpoczęciem nowego skanu."else"Nie udało się zlecić nowego skanu. Spróbuj ponownie.",android.widget.Toast.LENGTH_LONG).show()}
        },8)
        sources=WatcherUi.label(this,"",14f,muted=true).apply{tag="scan.live.sources";setTextIsSelectable(true);visibility=if(sourcesExpanded)View.VISIBLE else View.GONE}
        sourceContent=column().apply{tag="scan.sources.content";visibility=if(sourcesExpanded)View.VISIBLE else View.GONE;setPadding(WatcherUi.dp(this@ScanStatusActivity,16),WatcherUi.dp(this@ScanStatusActivity,16),WatcherUi.dp(this@ScanStatusActivity,16),WatcherUi.dp(this@ScanStatusActivity,16));background=WatcherUi.panel(this@ScanStatusActivity)}
        sourceContent.addView(sources)
        sourceContent.addSpaced(action("Wykryj moje grupy na Facebooku"){startActivity(android.content.Intent(this@ScanStatusActivity,JoinedGroupsActivity::class.java))})
        sourceContent.addSpaced(action("Dodaj grupę / profil w Managerze"){startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse(WatcherLink.ORIGIN+"/facebook-watcher/groups")))},8)
        sourceContent.addSpaced(WatcherUi.label(this,"Po zmianie źródeł zleć nowy skan.",13f,muted=true),8)
        body.addSpaced(action(if(sourcesExpanded)"Ukryj grupy i profile"else"Grupy i profile","scan.sources.toggle"){
            sourcesExpanded=!sourcesExpanded
            (body.findViewWithTag<Button>("scan.sources.toggle")).text=if(sourcesExpanded)"Ukryj grupy i profile"else"Grupy i profile"
            sourceContent.visibility=if(sourcesExpanded)View.VISIBLE else View.GONE
            sources.visibility=if(sourcesExpanded)View.VISIBLE else View.GONE
            sources.text=if(sourcesExpanded)"Odczytywanie źródeł…"else""
        },20)
        body.addSpaced(sourceContent,8)
        technicalReport=WatcherUi.label(this,"",13f,muted=true).apply{tag="scan.live.technical.report";setTextIsSelectable(true)}
        journal=WatcherUi.label(this,"",13f,muted=true).apply{tag="scan.live.journal";setTextIsSelectable(true);visibility=if(journalExpanded)View.VISIBLE else View.GONE}
        advancedContent=column().apply{tag="scan.advanced.content";visibility=if(journalExpanded)View.VISIBLE else View.GONE;setPadding(WatcherUi.dp(this@ScanStatusActivity,16),WatcherUi.dp(this@ScanStatusActivity,16),WatcherUi.dp(this@ScanStatusActivity,16),WatcherUi.dp(this@ScanStatusActivity,16));background=WatcherUi.panel(this@ScanStatusActivity)}
        advancedContent.addView(WatcherUi.label(this,"Szczegóły działania",16f,bold=true))
        advancedContent.addSpaced(technicalReport,8)
        advancedContent.addSpaced(WatcherUi.label(this,"Dziennik techniczny",16f,bold=true),20)
        advancedContent.addSpaced(journal,8)
        advancedContent.addSpaced(action("Test obrazu: okno i tło","scan.render.compare"){startActivity(android.content.Intent(this@ScanStatusActivity,RenderComparisonActivity::class.java))})
        body.addSpaced(action(if(journalExpanded)"Ukryj zaawansowane"else"Zaawansowane","scan.journal.toggle"){
            journalExpanded=!journalExpanded
            body.findViewWithTag<Button>("scan.journal.toggle").text=if(journalExpanded)"Ukryj zaawansowane"else"Zaawansowane"
            advancedContent.visibility=if(journalExpanded)View.VISIBLE else View.GONE
            journal.visibility=if(journalExpanded)View.VISIBLE else View.GONE
            journal.text=if(journalExpanded)"Odczytywanie dziennika…"else""
        },8)
        body.addSpaced(advancedContent,8)
        val scroll=ScrollView(this).apply{tag="scan.status.scroll";setBackgroundColor(WatcherUi.background);isFillViewport=true;addView(body,ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT))}
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(scroll){view,insets->val bars=insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars());view.setPadding(bars.left,bars.top,bars.right,bars.bottom);androidx.core.view.WindowInsetsCompat.CONSUMED}
        setContentView(scroll)
    }
    private fun activateManualScan(){
        ManualForegroundScan.enter(this,this)
        if(ManualForegroundScan.current(this)!=null&&WatcherAutomation.enabled(this)){
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            WatcherAutomation.onBackground(this)
        }
    }
    override fun onResume(){super.onResume();activateManualScan();refresh=lifecycleScope.launch{
        while(true){
            val showSources=sourcesExpanded;val showJournal=journalExpanded
            val value=withContext(Dispatchers.IO){runCatching{Snapshot(WatcherScanStatus.read(this@ScanStatusActivity),WatcherScanStatus.report(this@ScanStatusActivity),if(showSources)WatcherScanStatus.sourceReport(this@ScanStatusActivity)else null,if(showJournal)WatcherOutbox(this@ScanStatusActivity).use{it.status()}+"\n\n"+AppExitDiagnostics.text(this@ScanStatusActivity)+"\n\n"+ScanMemoryDiagnostics.text(this@ScanStatusActivity)+"\n"+ManualScanHandoff.failureCounts(this@ScanStatusActivity).entries.joinToString(" • "){"${it.key}: ${it.value}"}else null)}}
            value.onSuccess{snapshot->
                val state=snapshot.state
                phase.text=snapshot.report.lineSequence().firstOrNull().orEmpty()
                val compact=buildString{
                    if(state.total>0)appendLine("Źródła z próbą odczytu: ${maxOf(state.attempted,state.done)}/${state.total}")
                    else appendLine("Źródła: oczekiwanie na rozpoczęcie")
                    appendLine("Zamknięte: ${state.done} • Do ponowienia: ${state.retrying}")
                    append("Posty: ${state.posts} • Zdjęcia: ${state.photos} • Wysłane: ${state.uploads}")
                }
                if(status.text.toString()!=compact)status.text=compact
                progress.isIndeterminate=state.active&&state.total<=0
                progress.max=state.total.coerceAtLeast(1);progress.progress=maxOf(state.attempted,state.done).coerceIn(0,progress.max)
                currentSource.text=state.group;currentSource.contentDescription="Bieżące źródło: ${state.group}"
                currentSource.visibility=if(state.group.isNotBlank())View.VISIBLE else View.GONE
                val manual=ManualForegroundScan.current(this@ScanStatusActivity)!=null
                if(!manual)window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                val hint=if(manual)"Ręczny skan działa na tym ekranie. Schowanie aplikacji wstrzyma odczyt; wróć tutaj, aby kontynuować. Automat nadal działa w tle."else if(state.phase=="WAITING_UI"||state.reason=="WAITING_FOR_BACKGROUND")"Schowaj Watchera, aby kontynuować skan w tle."else if(state.reason in setOf("CAPTURE_PARTIAL","SLOT_PARTIAL"))"Skan zakończony z brakami. Sprawdź grupy i profile."else if(state.reason.isNotBlank())ScanStatusText.reason(state.reason).substringBefore(". ").trim().let{if(it.endsWith('.'))it else "$it."}else ""
                guidance.text=hint;guidance.visibility=if(hint.isBlank())View.GONE else View.VISIBLE
                val next=snapshot.report.lineSequence().firstOrNull{it.startsWith("Następne okno:") }?.substringAfter(": ")?.substringBefore(" (")
                nextScan.text=if(next==null)""else"Następny planowany skan: ${next.replace(Regex(":\\d{2}$"),"")}"
                nextScan.visibility=if(next==null)View.GONE else View.VISIBLE
                if(journalExpanded)technicalReport.text=snapshot.report
                if(sourcesExpanded&&snapshot.sources!=null&&sources.text.toString()!=snapshot.sources)sources.text=snapshot.sources
                if(journalExpanded&&snapshot.journal!=null&&journal.text.toString()!=snapshot.journal)journal.text=snapshot.journal
            }.onFailure{phase.text="Nie udało się odczytać stanu";guidance.text="Zapisane wyniki pozostają zachowane.";guidance.visibility=View.VISIBLE}
            delay(2_000)
        }
    }}
    override fun onSaveInstanceState(outState:Bundle){outState.putBoolean("sourcesExpanded",sourcesExpanded);outState.putBoolean("journalExpanded",journalExpanded);super.onSaveInstanceState(outState)}
    override fun onPause(){ManualForegroundScan.leave(this);window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);refresh?.cancel();refresh=null;super.onPause()}
}
