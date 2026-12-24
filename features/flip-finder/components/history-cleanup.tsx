"use client";
import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
export function HistoryCleanup({onCleared}:{onCleared:()=>void}){
 const inFlight=useRef(false);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function clear(){
  if(inFlight.current)return;inFlight.current=true;setBusy(true);setMessage('');
  try{
   const preview=await fetch('/api/history/cleanup',{cache:'no-store'});const plan=await preview.json();if(!preview.ok)throw new Error('Nie udało się przygotować usuwania. Poczekaj na zakończenie skanu i spróbuj ponownie.');
   if(!window.confirm(`Trwale usunąć ${plan.total} historycznych ofert ze wszystkich filtrów i źródeł z serwera wraz ze zbędnymi zdjęciami i raportami? Dane CRM, inwestycje, aktualne dopasowania i zaakceptowane oferty pozostaną.`))return;
   const response=await fetch('/api/history/cleanup',{method:'DELETE',headers:{'Content-Type':'application/json','x-facebook-watcher-action':'clear-watcher-history'},body:JSON.stringify({before:plan.before,token:plan.token})});
   if(!response.ok)throw new Error('Nie potwierdzono całego czyszczenia. Odśwież dane i spróbuj ponownie; pozostałe pliki automat ponowi.');
   const result=await response.json();setMessage(`Usunięto z serwera ${result.total} historycznych ofert.${result.imageCleanupPending?" Pozostałe zbędne zdjęcia są usuwane w tle.":""}`);onCleared();
  }catch(error){setMessage(error instanceof Error?error.message:'Nie udało się wyczyścić historii.');}finally{inFlight.current=false;setBusy(false);}
 }
 return <div className="space-y-2 border-t border-border/60 pt-3"><p className="text-xs text-muted-foreground">Historia starsza niż 30 dni od pierwszego znalezienia oferty jest automatycznie usuwana z serwera. CRM, inwestycje, aktualne dopasowania i zaakceptowane oferty pozostają zachowane.</p><Button variant="outline" disabled={busy} onClick={()=>void clear()}>{busy?'Usuwanie…':'Usuń historię z serwera'}</Button>{message?<p role="status" className="text-sm">{message}</p>:null}</div>;
}
