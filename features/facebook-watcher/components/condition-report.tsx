"use client";

import { useEffect, useRef, useState } from "react";
import { RENOVATION_RATES } from "../../renovation-estimate/estimate-renovation";
import { assessCondition } from "../condition-report";
import type { FacebookWatcherListing } from "../types";
import { mobileImageAsset } from "../visual-reposts";

// Single queue for all visible cards. Never send photos or text to an AI service.
let queue=Promise.resolve();
const cache=new Map<string,string>();
function read(url:string,signal:AbortSignal){
  const task=queue.then(async()=>{
    signal.throwIfAborted();
    if(cache.has(url))return cache.get(url)!;
    const response=await fetch(url,{credentials:"omit",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
    if(!response.ok)throw Error("image");
    const blob=await response.blob();
    if(!blob.type.startsWith("image/")||blob.size>8000000)throw Error("image");
    const {recognizeImageText}=await import("../../property-workspace/invoice-ocr");
    signal.throwIfAborted();
    const text=await recognizeImageText(new File([blob],"poster.jpg",{type:blob.type}),()=>{},signal);
    if(cache.size>=100)cache.delete(cache.keys().next().value!);
    cache.set(url,text.slice(0,6000));
    return cache.get(url)!;
  });
  queue=task.then(()=>{},()=>{});
  return task;
}

export function ConditionReport({item}:{item:FacebookWatcherListing}){
  const ref=useRef<HTMLDivElement>(null);
  const [attempt,retry]=useState(0);
  const [state,set]=useState({key:"",text:"",status:""});
  const urls=JSON.stringify(item.images.filter(u=>mobileImageAsset(u)).slice(0,3));
  const key=item.listingId+urls;
  useEffect(()=>{
    const node=ref.current;
    if(!node||urls==="[]")return;
    const controller=new AbortController();
    const {signal}=controller;
    async function run(){
      let text="",failed=0,done=0;
      const photos:string[]=JSON.parse(urls);
      set({key,text,status:"OCR w kolejce"});
      for(const url of photos){
        try{text+=". "+await read(url,signal);done++;}catch{failed++;}
        if(signal.aborted)return;
        set({key,text,status:done+failed<photos.length?"Odczyt napisów…":failed?"Niepełny odczyt zdjęć":"OCR · zdjęcia: "+done});
      }
    }
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();void run();}
    });
    observer.observe(node);
    return ()=>{observer.disconnect();controller.abort();};
  },[key,urls,attempt]);
  const result=assessCondition(item.title+". "+(item.description??""),state.key===key?state.text:"");
  const area=item.area;
  const {min,max}=RENOVATION_RATES.standard;
  const budget=result.index===0&&area&&area>0&&Number.isFinite(area)
    ?[min,max].map(rate=>Math.round(area*rate).toLocaleString("pl-PL")).join("–")+" zł":null;
  const status=state.key===key?state.status:"";
  return <div ref={ref} className="mt-3 rounded-xl bg-muted/40 px-3 py-2 text-sm">
    <details>
      <summary className="cursor-pointer py-1">
        <strong>Stan · {result.label}</strong>{result.risks.length>0?" · Sprawdź: "+result.risks.length:""}
        {status?<span className="block text-xs text-muted-foreground">{status}</span>:null}
      </summary>
      <div className="space-y-2 py-2">
        {result.evidence.map(({source,quote})=><p key={source+quote}>{source} · „{quote}”</p>)}
        {!result.evidence.length?<p>Brak jednoznacznej informacji o stanie całego mieszkania.</p>:null}
        {result.risks.map(risk=><p key={risk} className="font-semibold">{risk}</p>)}
        {budget?<p>Generalny remont · orientacyjnie {budget} przy {min}–{max} zł/m² według stawek standardowych Managera. Potwierdź zakres na miejscu.</p>:null}
        {result.index===0||result.index===1?<p>Przed flipem porównaj cenę zakupu i koszt prac z cenami sprzedaży po remoncie.</p>:null}
        <p className="text-xs text-muted-foreground">Ocena na podstawie słów w ogłoszeniu i napisów z maksymalnie trzech zdjęć Watchera. Nie ocenia instalacji ani wyglądu wnętrz.</p>
        {status==="Niepełny odczyt zdjęć"?<button type="button" className="underline" onClick={()=>retry(n=>n+1)}>Ponów OCR</button>:null}
      </div>
    </details>
  </div>;
}
