'use client';

import {useState, type FormEvent} from 'react';
import {amount, chargeBalance, isoDate, money, today, type Rental} from './model';

const button='min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-medium disabled:opacity-50';
const primary=button+' bg-primary text-primary-foreground';
const input='mt-1 block min-h-11 w-full rounded-xl border border-input bg-background px-3 py-2';

export function RentalPaymentPrompt({data,busy,onSave}:{data:Rental;busy:boolean;onSave:(next:Rental)=>Promise<boolean|undefined>}) {
 const [mode,setMode]=useState<'payment'|'promise'|null>(null);
 const [error,setError]=useState('');
 const period=today().slice(0,7);
 const charges=data.charges.filter(c=>c.period===period);
 const outstanding=charges.filter(c=>chargeBalance(data,c).remaining>0);
 const paid=charges.reduce((sum,c)=>sum+chargeBalance(data,c).paid,0);
 const remaining=outstanding.reduce((sum,c)=>sum+chargeBalance(data,c).remaining,0);
 if(!charges.length)return null;
 const monthLabel=new Intl.DateTimeFormat('pl-PL',{month:'long',year:'numeric',timeZone:'Europe/Warsaw'}).format(new Date(period+'-15T12:00:00Z'));
 async function save(event:FormEvent<HTMLFormElement>) {
  event.preventDefault();if(busy)return;setError('');
  const form=new FormData(event.currentTarget);
  try {
   let next:Rental;
   if(mode==='payment') {
    const date=isoDate(String(form.get('date')??''));
    if(date>today())throw Error('Podaj datę otrzymanej wpłaty. Przyszłą zapłatę zapisz jako zapowiedź.');
    const payments=outstanding.map(c=>({id:crypto.randomUUID(),chargeId:c.id,date,amount:amount(String(form.get(c.id)??'0')),notes:'',generated:false})).filter(p=>p.amount>0);
    if(!payments.length)throw Error('Wpisz kwotę otrzymanej wpłaty.');
    next={...data,payments:[...data.payments,...payments]};
   } else {
    const expectedDate=isoDate(String(form.get('expectedDate')??''));
    next={...data,charges:data.charges.map(c=>outstanding.some(o=>o.id===c.id)?{...c,paymentStatus:'promised',expectedDate}:c)};
   }
   if(await onSave(next))setMode(null);else setError('Nie zapisano zmian. Sprawdź komunikat błędu i spróbuj ponownie.');
  }catch(e){setError(e instanceof Error?e.message:'Nie udało się zapisać wpłaty.');}
 }
 return <section aria-label="Płatność za bieżący miesiąc" className="space-y-3 rounded-2xl border border-primary/40 bg-card p-4">
  <h3 className="text-lg font-semibold">{monthLabel} · {remaining?'Czy najemca zapłacił?':'Miesiąc opłacony'}</h3>
  <p>Wpłacono: {money(paid)} · pozostało: {money(remaining)}</p>
  {charges.map(c=><p key={c.id} className="text-sm">{c.kind==='rent'?'Czynsz':'Opłaty'} · {data.leases.find(l=>l.id===c.leaseId)?.tenant} · termin {c.dueDate} · pozostało {money(chargeBalance(data,c).remaining)}{c.expectedDate&&chargeBalance(data,c).remaining>0?` · zapowiedziano ${c.expectedDate}`:c.paymentStatus==='unpaid'&&chargeBalance(data,c).remaining>0?' · jeszcze nie zapłacili':''}</p>)}
  {remaining>0?<><div className="flex flex-wrap gap-2">
   <button className={primary} disabled={busy} onClick={()=>{setError('');setMode('payment');}}>Tak — dodaj wpłatę</button>
   <button className={button} disabled={busy} onClick={async()=>{setError('');if(await onSave({...data,charges:data.charges.map(c=>outstanding.some(o=>o.id===c.id)?{...c,paymentStatus:'unpaid',expectedDate:''}:c)}))setMode(null);else setError('Nie zapisano statusu. Spróbuj ponownie.');}}>Jeszcze nie</button>
   <button className={button} disabled={busy} onClick={()=>{setError('');setMode('promise');}}>Kiedy zapłaci?</button>
  </div>
  {mode?<form key={mode} aria-label={mode==='payment'?'Wpłata za bieżący miesiąc':'Zapowiedź za bieżący miesiąc'} onSubmit={event=>void save(event)} className="space-y-3 border-t pt-3">
   {mode==='payment'?<><p className="text-sm">Wpisz kwoty faktycznie otrzymane. Jeśli zapłacono tylko część, zmniejsz kwotę; brak wpłaty wpisz jako 0.</p><label className="block text-sm">Data otrzymania wpłaty<input className={input} name="date" type="date" required defaultValue={today()} max={today()}/></label>
    {outstanding.map(c=><label key={c.id} className="block text-sm">{c.kind==='rent'?'Otrzymany czynsz':'Otrzymane opłaty'} · {data.leases.find(l=>l.id===c.leaseId)?.tenant} (zł)<input className={input} name={c.id} inputMode="decimal" required defaultValue={String(chargeBalance(data,c).remaining/100)}/></label>)}</>
    :<label className="block text-sm">Zapowiedziana data zapłaty<input className={input} name="expectedDate" type="date" required defaultValue={outstanding.find(c=>c.expectedDate)?.expectedDate||today()}/></label>}
   <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy}>{busy?'Zapisywanie…':mode==='payment'?'Zapisz otrzymaną wpłatę':'Zapisz zapowiedź płatności'}</button><button type="button" className={button} disabled={busy} onClick={()=>{setMode(null);setError('');}}>Anuluj</button></div>
  </form>:null}</>:null}
  {error?<p role="alert" className="text-sm text-destructive">{error}</p>:null}
 </section>;
}
