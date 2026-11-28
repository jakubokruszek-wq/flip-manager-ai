"use client";
import { useEffect, useState, type KeyboardEvent } from 'react';
type Suggestion = {name:string};
export function StreetSearchInput({id,value,onChange,label,placeholder,maxLength=200,preserveBuilding=false,describedBy}:{id:string;value:string;onChange:(value:string)=>void;label:string;placeholder?:string;maxLength?:number;preserveBuilding?:boolean;describedBy?:string}) {
  const [focused,setFocused]=useState(false); const [dismissed,setDismissed]=useState<string|null>(null); const [active,setActive]=useState(-1);
  const [state,setState]=useState<{query:string;streets:Suggestion[];error:boolean}|null>(null);
  const suffix=preserveBuilding ? /\s+(\d+[a-zA-Z]?(?:[/-]\d+[a-zA-Z]?)?)$/.exec(value)?.[0]??'' : '';
  const query=(suffix?value.slice(0,-suffix.length):value).trim();
  useEffect(()=>{
    if(!focused||query.length<2||query.length>100)return;
    const controller=new AbortController();let alive=true;
    const timer=setTimeout(()=>{void fetch(`/api/price-radar/rcn/streets?${new URLSearchParams({q:query})}`,{signal:controller.signal,cache:'no-store'}).then(async response=>{if(!response.ok)throw Error('unavailable');const data=await response.json();if(alive)setState({query,streets:Array.isArray(data.streets)?data.streets:[],error:false});}).catch(()=>{if(alive&&!controller.signal.aborted)setState({query,streets:[],error:true});});},200);
    return()=>{alive=false;clearTimeout(timer);controller.abort();};
  },[focused,query]);
  const current=state?.query===query?state:null;const suggestions=current?.streets??[];
  const open=focused&&dismissed!==value&&suggestions.length>0;
  function choose(name:string){const next=name+suffix;onChange(next);setDismissed(next);setActive(-1);}
  function keyDown(event:KeyboardEvent<HTMLInputElement>){
    if(event.key==='Escape'){setDismissed(value);return;}
    if(!open)return;
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();setActive(index=>event.key==='ArrowDown'?(index+1)%suggestions.length:(index<=0?suggestions.length:index)-1);}
    if(event.key==='Enter'&&active>=0&&active<suggestions.length){event.preventDefault();choose(suggestions[active].name);}
  }
  return <div className="relative min-w-0"><label htmlFor={id} className="text-sm font-medium">{label}</label><input id={id} value={value} onChange={event=>{onChange(event.target.value);setActive(-1);setDismissed(null);}} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)} onKeyDown={keyDown} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-suggestions`} aria-activedescendant={open&&active>=0?`${id}-option-${active}`:undefined} aria-describedby={describedBy} autoComplete="off" required minLength={2} maxLength={maxLength} placeholder={placeholder} className="mt-2 block min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm"/>
  <p className="mt-1 text-xs text-muted-foreground">Wykaz ulic: <a href="https://nowa.mapa.lodz.pl/" target="_blank" rel="noopener noreferrer" className="underline">Mapa Łodzi</a>.</p>
  {open?<ul id={`${id}-suggestions`} role="listbox" aria-label="Ulice w Łodzi" className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border bg-background p-1 shadow-lg">{suggestions.map((street,index)=><li key={street.name} role="presentation"><button id={`${id}-option-${index}`} role="option" aria-selected={active===index} type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>choose(street.name)} className={`min-h-11 w-full rounded-md px-3 py-2 text-left text-sm ${active===index?'bg-muted':''}`}>{street.name}<span className="ml-2 text-xs text-muted-foreground">Łódź</span></button></li>)}</ul>:null}
  {focused&&query.length>=2&&current?.error?<p className="mt-1 text-xs text-muted-foreground">Podpowiedzi są chwilowo niedostępne. Możesz wpisać pełną nazwę ulicy.</p>:null}
  {focused&&query.length>=2&&current&&!current.error&&!suggestions.length?<p className="mt-1 text-xs text-muted-foreground">Brak pasującej ulicy. Wpisz fragment nazwy bez miasta.</p>:null}
  </div>;
}
