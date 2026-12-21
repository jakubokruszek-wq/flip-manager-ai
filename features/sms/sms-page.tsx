"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { MessageSquare, MessageCircle, RefreshCw, Send, Smartphone, Sparkles, Banknote, PencilLine, Trash2 } from "lucide-react";
import { phoneCandidates, proposal, statusLabel, failureAdvice, stageLabel, type SmsSnapshot, type SmsThread } from "./model";

import styles from "./sms-page.module.css";
import { SmsPushSettings } from "./push-settings";

const input="w-full min-w-0 rounded-xl border border-border bg-background px-3 py-3 text-base";
const button="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-semibold disabled:opacity-40";
const card="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6";
async function post(body:Record<string,unknown>) {
  const response=await fetch("/api/sms",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"Nie udało się wykonać operacji.");return data;
}

export function SmsPage({listingId,startNew=false,initialTopic="",initialThread}:{listingId?:string;startNew?:boolean;initialTopic?:string;initialThread?:string}) {
  const [data,setData]=useState<SmsSnapshot|null>(null);
  const [selected,setSelected]=useState<string|null>(initialThread??null);
  const [phone,setPhone]=useState("");
  const [title,setTitle]=useState(initialTopic);
  const [confirmed,setConfirmed]=useState(false);
  const [text,setText]=useState("");
  const [price,setPrice]=useState("");
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState("");
  const [error,setError]=useState("");
  const [syncWarning,setSyncWarning]=useState("");
  const [replyGoal,setReplyGoal]=useState("reply");
  const [replyNotes,setReplyNotes]=useState("");
  const [replyQuestion,setReplyQuestion]=useState("");
  const command=useRef<{id:string;thread:string;text:string}|null>(null);
  const syncing=useRef(false);
  const syncStatus=useCallback(async()=>{
    if(syncing.current)return;
    syncing.current=true;
    try {const result=await post({action:"refresh"});return result;} finally {syncing.current=false;}
  },[]);
  const refresh=useCallback(async()=>{
    const response=await fetch(`/api/sms${listingId?`?listing=${encodeURIComponent(listingId)}`:""}`,{cache:"no-store"});
    const snapshot=await response.json();if(!response.ok)throw new Error(snapshot.error||"Nie udało się odczytać rozmów.");
    setData(snapshot);
    if(listingId&&!startNew)setSelected(current=>current??snapshot.threads.find((t:SmsThread)=>t.listing_id===listingId)?.id??null);
  },[listingId,startNew]);
  useEffect(()=>{
    let active=true;
    const load=async()=>{await refresh();try{const result=await syncStatus();if(active&&result)setSyncWarning(result.unavailable&&!result.checked?"Nie udało się potwierdzić statusu w SMSGate. Sprawdź połączenie; nie ponawiaj wiadomości o nieznanym statusie.":"");}catch{if(active)setSyncWarning("Sprawdzenie statusów SMSGate jest chwilowo niedostępne. Pokazujemy ostatnie potwierdzone dane.");}finally{if(active)await refresh();}};
    const initial=setTimeout(()=>{void load().catch(e=>{if(active)setError(e.message);});},0);
    const timer=setInterval(()=>{if(document.visibilityState==="visible")void load().catch(()=>undefined);},30_000);
    return ()=>{active=false;clearTimeout(initial);clearInterval(timer);};
  },[refresh,syncStatus]);
  async function act(run:()=>Promise<void>){setBusy(true);setError("");setFeedback("");try{await run();}catch(e){setError(e instanceof Error?e.message:"Błąd połączenia.");}finally{setBusy(false);}}
  const thread=data?.threads.find(t=>t.id===selected);
  const messages=data?.messages.filter(m=>m.thread_id===selected)??[];
  const pending=messages.some(m=>m.direction==="out"&&["prepared","submitting","unknown","queued"].includes(m.status));
  const draftTitle=data?.listing?.title||data?.listing?.address||title||thread?.title||"mieszkanie";
  const candidates=phoneCandidates(data?.listing?.description??"");
  const unreadIds=messages.filter(m=>m.direction==="in"&&!m.read_at).map(m=>m.id).join(",");
  useEffect(()=>{
    if(!selected||!unreadIds||document.visibilityState!=="visible")return;
    const ids=unreadIds.split(",");let active=true;
    void post({action:"markRead",threadId:selected,messageIds:ids}).then(()=>{
      if(active)setData(current=>current?{...current,messages:current.messages.map(m=>ids.includes(m.id)?{...m,read_at:new Date().toISOString()}:m)}:current);
    }).catch(()=>undefined);return()=>{active=false;};
  },[selected,unreadIds]);
  const suggest=(goal=replyGoal)=>act(async()=>{
    const target=selected;if(!target)return;
    const result=await post({action:"suggestReply",threadId:target,goal,notes:replyNotes,price:goal==="price"?Number(price)||null:undefined});
    if(result.question){setReplyQuestion(result.question);setText("");command.current=null;setFeedback(result.source==="unavailable"?"Analiza rozmowy jest chwilowo niedostępna. Możesz napisać wiadomość ręcznie.":"Uzupełnij informację dla pomocnika w fioletowym panelu, a potem przygotuj odpowiedź ponownie.");return;}
    setReplyQuestion("");setText(result.text);command.current=null;
    setFeedback(result.source==="ai"?"Szkic AI gotowy. Sprawdź treść, cenę i odbiorcę przed wysyłką.":"Przygotowano szablon odpowiedzi. AI jest chwilowo niedostępne — sprawdź i uzupełnij treść.");
  });
  const start=()=>act(async()=>{
    const result=await post({action:"start",listingId,phone,title:title.trim()||data?.listing?.title||data?.listing?.address||"Rozmowa SMS",confirmed});
    setSelected(result.threadId);setText("");setPrice("");setReplyNotes("");setReplyQuestion("");command.current=null;await refresh();
  });
  const send=()=>act(async()=>{
    if(!selected)return;
    const previous=command.current;
    const id=previous?.thread===selected && previous?.text===text ? previous.id : crypto.randomUUID();
    command.current={id,thread:selected,text};
    const result=await post({action:"send",threadId:selected,commandId:id,text});
    setText("");command.current=null;
    setFeedback(result.expired?"Wiadomość wygasła przed wysłaniem. Sprawdź propozycję i wyślij ją ponownie, jeśli nadal jest aktualna.":result.uncertain?"Nie mamy jeszcze potwierdzenia. Sprawdź status; wiadomość nie zostanie wysłana ponownie automatycznie.":"Wiadomość zapisana. Status doręczenia pojawi się w rozmowie.");
    await refresh();
  });
  const newConversation=()=>{setSelected(null);setPhone("");setTitle("");setConfirmed(false);setReplyNotes("");setReplyQuestion("");setText("");setPrice("");command.current=null;setFeedback("");setError("");};
  const deleteThread=(target:SmsThread)=>act(async()=>{
    if(!window.confirm(`Usunąć numer ${target.phone} i całą rozmowę z Managera? Numer oraz treść historii zostaną usunięte. Kopie w SMSGate i u odbiorcy pozostają.`))return;
    await post({action:"deleteThread",threadId:target.id});
    if(selected===target.id){setSelected(null);setText("");setPrice("");command.current=null;}
    setPhone("");setTitle("");setConfirmed(false);
    await refresh();setFeedback("Numer i historia rozmowy zostały usunięte z Managera.");
  });
  const deleteMessage=(id:string)=>act(async()=>{
    if(!selected||!window.confirm("Usunąć treść tej wiadomości z historii Managera? Kopie w SMSGate i u odbiorcy pozostają."))return;
    await post({action:"deleteMessage",threadId:selected,messageId:id});await refresh();setFeedback("Treść wiadomości została usunięta z historii Managera.");
  });
  const clearFailed=()=>act(async()=>{
    if(!selected||!window.confirm("Usunąć treść wszystkich nieudanych prób w tej rozmowie z historii Managera? Kopie w SMSGate pozostają."))return;
    const result=await post({action:"clearFailed",threadId:selected});await refresh();setFeedback(`Usunięto nieudane próby: ${result.removed}.`);
  });
  const newForm = (<div className={card}><h2 className="flex items-center gap-2 text-xl font-semibold"><MessageSquare className="size-5"/>{data?.listing?"Rozmowa w sprawie oferty":"Nowa rozmowa"}</h2>
          {data?.listing?<><p className="break-words font-semibold">{draftTitle}</p><Link className="text-sm text-gold underline" href={`/deals/${data.listing.id}`}>Wróć do oferty</Link></>:null}<label className="block space-y-1 text-sm">Mieszkanie / temat rozmowy<input className={input} value={title||data?.listing?.title||data?.listing?.address||""} maxLength={200} onChange={e=>setTitle(e.target.value)}/></label>
          <label className="block space-y-1 text-sm">Telefon sprzedającego<input className={input} autoComplete="tel" type="tel" value={phone} onChange={e=>{setPhone(e.target.value);setConfirmed(false);}} placeholder="+48 123 456 789"/></label>
          {candidates.length?<div className="space-y-2"><p className="text-xs text-muted-foreground">Numery rozpoznane w treści — sprawdź je w ogłoszeniu:</p>{candidates.map(p=><button className={button} key={p} onClick={()=>{setPhone(p);setConfirmed(false);}}>{p}</button>)}</div>:data?.listing?<p className="text-sm text-muted-foreground">W treści nie rozpoznano numeru. Odsłoń telefon w oryginalnym ogłoszeniu i wpisz go tutaj.</p>:null}
          <label className="flex items-start gap-3 text-sm"><input className="mt-1 size-4 shrink-0" type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Sprawdziłem numer i chcę prowadzić z nim rozmowę o tej ofercie.</label>
          <button className={button} disabled={busy||!confirmed||!phone.trim()||!(title.trim()||data?.listing?.title||data?.listing?.address)} onClick={start}>Otwórz rozmowę</button>
        </div>);
  return <main className="mx-auto w-full max-w-6xl space-y-6 p-4 pb-24 sm:p-8">
    <header className="space-y-2"><h1 className="text-3xl font-semibold">Rozmowy SMS</h1><p className="text-sm text-muted-foreground">Propozycje i odpowiedzi sprzedających. Wysyłka z Twojego telefonu i Twojej karty SIM.</p><Link className={`${button} bg-gold text-black`} href="/sms?new=1" aria-disabled={busy} onClick={e=>{if(busy){e.preventDefault();return;}if(startNew&&!listingId)newConversation();}}>Nowa rozmowa / inne mieszkanie</Link></header>
    {error?<p role="alert" className="rounded-xl border border-red-500/30 p-4 text-red-400">{error}</p>:null}
    {syncWarning?<p role="status" className="rounded-xl border border-amber-500/30 p-4 text-amber-400">{syncWarning}</p>:null}
    {feedback?<p role="status" className="rounded-xl border border-emerald-500/30 p-4 text-emerald-400">{feedback}</p>:null}
    {!data&&!error?<p role="status">Wczytuję rozmowy…</p>:null}
    {!thread?newForm:null}
    <SmsPushSettings/>
    <PhoneSetup connection={data?.connection??null} disabled={busy} onAction={act} refresh={refresh}/>
    {data?.connection?.enabled?<section aria-label="Gotowość SMS" className={card}><h2 className="text-lg font-semibold">Połączenie zapisane · SIM {data.connection.sim_number}</h2><p className="text-sm">Wysyłka: {(data.connection.sending_verified??data.messages.some(m=>m.direction==="out"&&["sent","delivered"].includes(m.status)))?"potwierdzona wcześniejszą wiadomością":"jeszcze niepotwierdzona — potrzebny krótki test"}.</p><p className="text-sm text-muted-foreground">Automatyczne statusy z telefonu: {data.connection.last_webhook_at?`ostatnie potwierdzenie ${new Date(data.connection.last_webhook_at).toLocaleString("pl-PL")}`:"brak potwierdzenia. Manager sprawdza też statusy w usłudze SMSGate co około 30 sekund podczas otwartej strony."}</p>{data.connection.last_webhook_error?<p role="alert" className="rounded-xl border border-red-500/30 p-3 text-sm text-red-400">Ostatnia próba dostarczenia zdarzenia miała nieprawidłowy podpis lub czas. Skopiuj aktualny Signing key z SMSGate do formularza powyżej i sprawdź automatyczną datę oraz godzinę w telefonie.</p>:null}<p className="text-xs text-muted-foreground">Zapisanie połączenia nie sprawdza uprawnienia Androida do wysyłania SMS-ów. Stan uprawnień potwierdzisz na telefonie, a skuteczną wysyłkę — nowym testem.</p></section>:null}
    <div className="grid min-w-0 gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
      <aside className={card}><h2 className="text-xl font-semibold">Twoje rozmowy</h2>
        <button className={button} disabled={busy} onClick={()=>act(async()=>{const result=await post({action:"reconcile"});await refresh();setFeedback(result.unavailable?"Części statusów nie udało się potwierdzić. Nie ponawiaj wiadomości o nieznanym statusie.":"Statusy zostały odświeżone. Brak potwierdzenia nie uruchamia ponownej wysyłki.");})}><RefreshCw className="size-4"/>Sprawdź statusy</button>
        {!data?.threads.length?<p className="text-sm text-muted-foreground">Otwórz ofertę w Finderze i wybierz „Napisz SMS / złóż propozycję” lub utwórz nową rozmowę.</p>:null}
        <div className="space-y-2">{data?.threads.map(t=><div key={t.id} className={styles.threadRow} data-selected={selected===t.id}><button className={`w-full p-3 text-left ${selected===t.id?"bg-gold/10":""}`} disabled={busy} onClick={()=>{setSelected(t.id);setText("");setPrice("");setReplyNotes("");setReplyQuestion("");setFeedback("");command.current=null;}}><span className="block break-words font-semibold">{t.title}</span><span className="text-sm text-muted-foreground">{t.phone}</span><span className={styles.stageBadge} data-stage={t.stage??"new"}>{t.is_inbox?"Wybierz mieszkanie":stageLabel[t.stage??"new"]}{data.messages.some(m=>m.thread_id===t.id&&m.direction==="in"&&!m.read_at)?" · Nowa odpowiedź":""}</span></button><button className="min-h-11 w-full border-t border-border px-3 py-2 text-left text-xs font-semibold text-red-400 disabled:opacity-40" disabled={busy} aria-label={`Usuń numer ${t.phone} i rozmowę`} onClick={()=>deleteThread(t)}>Usuń numer i rozmowę</button></div>)}</div>
      </aside>
      <section className="min-w-0 space-y-6">
        {thread?<div className={`${card} ${styles.threadCard}`}>
          <div className={styles.conversationHeader}><div><h2 className="break-words text-xl font-semibold">{thread.title}</h2><p className="text-muted-foreground">{thread.phone}</p></div>{thread.listing_id?<Link className={button} href={`/deals/${thread.listing_id}`}>Otwórz ofertę</Link>:null}</div>
          {!thread.is_inbox?<label className="block space-y-1 text-sm">Status sprawy<select aria-label="Status sprawy" className={input} value={thread.stage??"new"} disabled={busy} onChange={e=>{const stage=e.target.value;void act(async()=>{await post({action:"setStage",threadId:thread.id,stage});await refresh();});}}>{Object.entries(stageLabel).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>:null}
          {messages.some(m=>m.status==="failed")?<button className={`${button} text-red-400`} disabled={busy} onClick={clearFailed}><Trash2 className="size-4"/>Usuń nieudane próby w tej rozmowie</button>:null}
          <section className={styles.historySection}><h3 className={styles.sectionHeading}><MessageCircle/>Historia rozmowy</h3><div className={styles.historyLegend} aria-label="Kolory wiadomości"><span><i aria-hidden="true"/>Ty · po prawej</span><span><i aria-hidden="true"/>Sprzedający · po lewej</span></div><div aria-label="Historia rozmowy" className={styles.history}>
            {messages.length?messages.map(m=><article key={m.id} data-direction={m.direction} className={styles.message}><div className={styles.messageSender}>{m.direction==="out"?<Send aria-hidden="true"/>:<MessageCircle aria-hidden="true"/>}{m.direction==="out"?"Ty · wiadomość wychodząca":"Sprzedający · odpowiedź"}</div><p className={styles.messageBody}>{m.body}</p><p className={styles.messageMeta}>{statusLabel[m.status]??m.status} · {new Date(m.created_at).toLocaleString("pl-PL")}</p>{m.status_checked_at?<p className={styles.messageMeta}>Status sprawdzony: {new Date(m.status_checked_at).toLocaleString("pl-PL")}</p>:null}{m.status==="failed"?<p role="note" className={styles.failedNote}>{failureAdvice[m.failure_code??""]??"Ta próba nie została wysłana. Wybierz Sprawdź statusy, aby pobrać przyczynę z SMSGate."}</p>:null}{m.direction==="in"&&thread.is_inbox?<label className="block space-y-1 text-sm">Mieszkanie dla tej odpowiedzi<select aria-label="Mieszkanie dla tej odpowiedzi" className={input} value="" disabled={busy} onChange={e=>{const target=e.target.value;if(target)void act(async()=>{await post({action:"assignReply",messageId:m.id,threadId:target});setSelected(target);await refresh();});}}><option value="">Wybierz mieszkanie</option>{data?.threads.filter(t=>t.phone===thread.phone&&!t.is_inbox).map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label>:null}{["failed","sent","delivered","received"].includes(m.status)?<button className={styles.deleteMessage} disabled={busy} onClick={()=>deleteMessage(m.id)}><Trash2 aria-hidden="true"/>Usuń z historii</button>:null}</article>):<p className="text-sm text-muted-foreground">Przygotuj pierwszą wiadomość. Samo utworzenie rozmowy nie wysyła SMS-a.</p>}
          </div></section>
          {!thread.is_inbox?<><div className={styles.preparation}><div className={styles.pricePanel}><h3 className={styles.sectionHeading}><Banknote/>Propozycja ceny</h3><div className={styles.priceFields}><label className="min-w-0 flex-1 space-y-1 text-sm">Wstępnie proponowana cena (opcjonalnie)<input className={input} inputMode="decimal" type="number" disabled={busy} min="1" max="100000000" value={price} onChange={e=>setPrice(e.target.value)}/></label><button className={button} disabled={busy||(messages.some(m=>m.direction==="in")&&!Number(price))} onClick={()=>{if(messages.some(m=>m.direction==="in"))void suggest("price");else setText(proposal(thread.title,Number(price)));}}>Przygotuj propozycję</button></div></div>
          <div className={`${styles.aiPanel} space-y-3`}><h3 className={styles.sectionHeading}><Sparkles/>Pomoc w odpowiedzi · AI</h3><label className="block space-y-1 text-sm">Cel odpowiedzi<select aria-label="Cel odpowiedzi" className={input} disabled={busy} value={replyGoal} onChange={e=>setReplyGoal(e.target.value)}><option value="reply">Odpowiedz na ostatnią wiadomość</option><option value="viewing">Zaproponuj oglądanie</option><option value="documents">Zapytaj o dokumenty i opłaty</option><option value="price">Złóż propozycję ceny z pola powyżej</option></select></label><p className="text-xs text-muted-foreground">Pomocnik analizuje do 40 ostatnich wiadomości: pytania, odpowiedzi i wcześniejsze ustalenia. Po kliknięciu przekażemy ten kontekst AI do przygotowania szkicu. Wysyłkę zatwierdzasz Ty.</p>{replyQuestion?<div role="note" className={styles.ownerQuestion}><strong>Pomocnik potrzebuje informacji</strong><p>{replyQuestion}</p></div>:null}<label className="block space-y-1 text-sm">Twoje wskazówki (opcjonalnie)<textarea className={`${input} min-h-24`} maxLength={600} disabled={busy} value={replyNotes} onChange={e=>setReplyNotes(e.target.value)} placeholder="Np. mogę obejrzeć jutro po 17; zależy mi na dokumentach przed spotkaniem."/></label><button className={button} disabled={busy||(replyGoal==="price"&&!Number(price))} onClick={()=>void suggest()}>Przygotuj odpowiedź do sprawdzenia</button></div>
          </div><section aria-label="Napisz wiadomość" className={styles.composer}><h3 className={styles.sectionHeading}><PencilLine/>Twoja wiadomość do wysłania</h3>
          <label className="block space-y-2 font-semibold">Wiadomość<textarea className={`${input} min-h-36 font-normal`} maxLength={1000} disabled={busy} value={text} onChange={e=>setText(e.target.value)} placeholder="Napisz wiadomość lub przygotuj propozycję powyżej."/></label>
          <p className="text-xs text-muted-foreground">{text.length}/1000 znaków. Dłuższy tekst może zostać podzielony na kilka SMS-ów. Przed wysyłką sprawdź treść i numer.</p>
          <button className={`${button} ${styles.sendButton}`} disabled={busy||!data?.connection?.enabled||!text.trim()||pending} onClick={send}><Send className="size-4"/>Wyślij z mojego telefonu</button>
          {pending?<p className={styles.pendingNote}>Czekamy na status poprzedniej wiadomości. „Sprawdź statusy” sprawdzi doręczenie lub dokończy przekazywanie zapisanej wiadomości.</p>:null}
          <p className="text-xs text-muted-foreground">Odpowiedzi trafiają do rozmowy o mieszkaniu. Szkic możesz poprawić; każdą wysyłkę zatwierdzasz Ty.</p></section><div className={`${styles.tools} space-y-2`}>
          <button className={button} disabled={busy} onClick={()=>setText("Test połączenia Flip Manager.")}>Przygotuj krótki test telefonu</button><p className="text-xs text-muted-foreground">Do testu wybierz rozmowę ze swoim drugim numerem. Przycisk wpisuje krótki tekst w polu Wiadomość. Wysyłkę zatwierdzasz osobno.</p>
          </div></>:<p className="text-sm text-muted-foreground">Ten numer dotyczy kilku mieszkań. Wybierz właściwe mieszkanie przy odpowiedzi poniżej.</p>}
        </div>:null}

      </section>
    </div>
  </main>;
}

function PhoneSetup({connection,disabled,onAction,refresh}:{connection:SmsSnapshot["connection"];disabled:boolean;onAction:(run:()=>Promise<void>)=>Promise<void>;refresh:()=>Promise<void>}) {
  const [login,setLogin]=useState("");const [password,setPassword]=useState("");const [signingKey,setSigningKey]=useState("");
  const [keySaved,setKeySaved]=useState(false);
  const [devices,setDevices]=useState<{id:string;name:string}[]>([]);const [device,setDevice]=useState("");const [sim,setSim]=useState("1");
  return <details className={card} open={!connection?.enabled || Boolean(connection?.last_webhook_error) || Boolean(connection?.enabled&&!connection.last_webhook_at)}><summary className="flex cursor-pointer items-center gap-2 text-lg font-semibold"><Smartphone className="size-5"/>{connection?.enabled?`Skonfigurowano: ${connection.device_name} · SIM ${connection.sim_number}`:"Połącz telefon do SMS-ów"}</summary>
    {connection?<><div className="space-y-3 rounded-xl border border-border p-3"><h3 className="font-semibold">Odbieranie odpowiedzi — Signing key</h3><p className="text-sm text-muted-foreground">W SMSGate otwórz Settings → Webhooks → Signing key. Skopiuj klucz i wklej go tutaj. To osobny klucz, niezależny od hasła Cloud.</p><label className="block space-y-1 text-sm">Nowy Signing key<input className={input} type="password" autoComplete="new-password" value={signingKey} onChange={e=>{setSigningKey(e.target.value);setKeySaved(false);}}/></label><button className={button} disabled={disabled||signingKey.trim().length<8} onClick={()=>onAction(async()=>{await post({action:"updateSigningKey",signingKey});setSigningKey("");setKeySaved(true);await refresh();})}>Zapisz klucz odbierania</button>{keySaved?<p role="status" className="text-sm text-emerald-400">Klucz zapisany. Czekamy na podpisane zdarzenie z telefonu. W SMSGate ponów dostarczenie odpowiedzi w kolejce Webhooks albo wyślij nową odpowiedź testową z drugiego numeru.</p>:null}</div><p className="text-sm text-muted-foreground">SMSGate musi działać na telefonie, mieć internet oraz zgodę na SMS-y. Treść i odbiorca wiadomości wychodzących przechodzą przez usługę SMSGate. Koszt SMS-ów zależy od Twojej taryfy.</p><button className={button} disabled={disabled} onClick={()=>onAction(async()=>{await post({action:"disconnect"});await refresh();})}>Rozłącz telefon</button></>:<>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground"><li>Zainstaluj <a href="https://github.com/capcom6/android-sms-gateway/releases/latest" target="_blank" rel="noreferrer" className="text-gold underline">oficjalną aplikację SMSGate na Androida</a> i nadaj jej uprawnienia: Ustawienia telefonu → Aplikacje → SMSGate → Uprawnienia → SMS → Zezwól. Włącz też Start on boot w SMSGate.</li><li>Włącz Cloud Server oraz Start Service. Jeśli zlecenia czekają, w Settings → Cloud server → Notification channel wybierz SSE Only i uruchom usługę ponownie. Wpisz poniżej login i hasło pokazywane przez aplikację.</li><li>W ustawieniach SMSGate → Webhooks odczytaj „Signing key” (klucz podpisu) i wpisz go poniżej. Jest potrzebny do odbierania odpowiedzi.</li></ol>
      <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm">Login Cloud<input className={input} autoComplete="off" value={login} onChange={e=>{setLogin(e.target.value);setDevices([]);setDevice("");}}/></label><label className="space-y-1 text-sm">Hasło Cloud<input className={input} type="password" autoComplete="new-password" value={password} onChange={e=>{setPassword(e.target.value);setDevices([]);setDevice("");}}/></label></div>
      <button className={button} disabled={disabled||!login||!password} onClick={()=>onAction(async()=>{const result=await post({action:"devices",login,password});setDevices(result.devices);setDevice(result.devices[0]?.id??"");})}>Znajdź mój telefon</button>
      {devices.length?<><label className="block space-y-1 text-sm">Telefon<select className={input} value={device} onChange={e=>setDevice(e.target.value)}>{devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><label className="block space-y-1 text-sm">Karta SIM<select className={input} value={sim} onChange={e=>setSim(e.target.value)}><option value="1">SIM 1</option><option value="2">SIM 2</option><option value="3">SIM 3</option></select></label><label className="block space-y-1 text-sm">Signing key z ustawień Webhooks<input className={input} type="password" autoComplete="new-password" value={signingKey} onChange={e=>setSigningKey(e.target.value)}/></label><button className={`${button} bg-gold text-black`} disabled={disabled||!device||signingKey.length<8} onClick={()=>onAction(async()=>{await post({action:"connect",login,password,signingKey,deviceId:device,simNumber:Number(sim)});setLogin("");setPassword("");setSigningKey("");setDevices([]);await refresh();})}>Połącz telefon</button></>:null}
      <p className="text-sm text-muted-foreground">Po połączeniu utwórz rozmowę ze swoim drugim numerem i wyślij krótką wiadomość testową.</p>
      <p className="text-xs text-muted-foreground">Dane połączenia zapisujemy w szyfrowanym magazynie serwera. Do rozmów przyjmujemy tylko odpowiedzi z numerów, do których wysłałeś SMS z Managera. Pozostałych SMS-ów nie zapisujemy.</p>
    </>}
  </details>;
}
