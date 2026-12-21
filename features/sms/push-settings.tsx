"use client";
import {useEffect,useState} from 'react';
async function post(body:Record<string,unknown>){const r=await fetch('/api/sms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw new Error(d.error??'Nie udało się zapisać powiadomień.');return d;}
export function SmsPushSettings(){
 const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[available,setAvailable]=useState(false);
 useEffect(()=>{let active=true;void Promise.resolve().then(async()=>{
  const supported='serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
  if(active)setAvailable(supported);if(!supported)return;
  await navigator.serviceWorker.register('/sw.js');const reg=await navigator.serviceWorker.ready;const sub=await reg.pushManager.getSubscription();
  if(sub){const d=await post({action:'pushStatus',endpoint:sub.endpoint});if(active)setEnabled(d.enabled);}
 }).catch(()=>{if(active)setMessage('Nie udało się odczytać ustawień powiadomień.');});return()=>{active=false;};},[]);
 async function toggle(){setBusy(true);setMessage('');try{
  if(!enabled&&Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted')throw new Error('Zezwól na powiadomienia dla Managera w ustawieniach przeglądarki.');
  await navigator.serviceWorker.register('/sw.js');const reg=await navigator.serviceWorker.ready;let sub=await reg.pushManager.getSubscription();
  if(enabled){if(sub)await post({action:'disablePush',endpoint:sub.endpoint});setEnabled(false);setMessage('Powiadomienia SMS wyłączone na tym urządzeniu.');return;}
  const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();
  if(permission!=='granted')throw new Error('Zezwól na powiadomienia dla Managera w ustawieniach przeglądarki.');
  if(!sub){const key=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;if(!key)throw new Error('Powiadomienia nie są skonfigurowane.');
   const registration=await navigator.serviceWorker.ready;
   const bytes=Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
   sub=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});}
  await post({action:'savePush',subscription:sub.toJSON()});setEnabled(true);setMessage('Powiadomimy o nowych odpowiedziach, także po zamknięciu Managera.');
 }catch(e){setMessage(e instanceof Error?e.message:'Błąd ustawień powiadomień.');}finally{setBusy(false);}}
 return <details className="rounded-2xl border border-border bg-card p-4"><summary className="cursor-pointer font-semibold">Powiadomienia o odpowiedziach SMS · {enabled?'włączone':'wyłączone'}</summary><p className="my-3 text-sm text-muted-foreground">Kliknięcie powiadomienia otworzy rozmowę. Treść SMS-a i numer pozostają ukryte na ekranie blokady. Ustawienie dotyczy tylko tego urządzenia i nie zmienia Findera TOP.</p><button className="min-h-11 rounded-xl border border-border px-4 font-semibold disabled:opacity-40" disabled={busy||!available} onClick={()=>void toggle()}>{enabled?'Wyłącz powiadomienia SMS':'Włącz powiadomienia SMS'}</button>{!available?<p className="mt-2 text-sm">Ta przeglądarka nie udostępnia Web Push. Na iPhonie otwórz Managera dodanego do ekranu głównego.</p>:null}{message?<p role="status" className="mt-3 text-sm">{message}</p>:null}</details>;
}
