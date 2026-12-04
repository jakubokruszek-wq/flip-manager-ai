'use client';

import {expenseKinds,money,today,type Expense,type Rental} from './model';

const kinds=['coopRent','coopWater','coopHeating','coopOther','electricity','gas','internetTV','otherOperating','operating'] as const;
const button='min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-medium disabled:opacity-50';
export function OwnerExpensesPrompt({data,busy,onEdit}:{data:Rental;busy:boolean;onEdit:(row:Record<string,unknown>)=>void}) {
 const period=today().slice(0,7);
 const expenses=data.expenses.filter(e=>(e.settlementPeriod??e.date.slice(0,7))===period);
 const monthLabel=new Intl.DateTimeFormat('pl-PL',{month:'long',year:'numeric',timeZone:'Europe/Warsaw'}).format(new Date(period+'-15T12:00:00Z'));
 function edit(kind:keyof typeof expenseKinds,row?:Expense) {
  onEdit(row?{...row,date:row.paid?row.date:today(),paid:true}:{id:crypto.randomUUID(),date:today(),settlementPeriod:period,description:expenseKinds[kind],amount:0,kind,paid:true,renovationId:null});
 }
 return <section aria-label="Twoje opłaty za bieżący miesiąc" className="space-y-3 rounded-2xl border bg-card p-4">
  <h3 className="text-lg font-semibold">Twoje opłaty · {monthLabel}</h3>
  <p className="text-sm">Potwierdź własne przelewy i wpisz faktycznie zapłacone kwoty. To wydatki mieszkania, oddzielne od wpłat najemcy.</p>
  <p>Zapłacono: {money(expenses.filter(e=>e.paid&&kinds.some(k=>k===e.kind)).reduce((sum,e)=>sum+e.amount,0))}</p>
  {kinds.filter(kind=>['coopRent','electricity','gas','internetTV'].includes(kind)||expenses.some(e=>e.kind===kind)).map(kind=>{
   const rows=expenses.filter(e=>e.kind===kind);
   return <div key={kind} className="space-y-2 border-t pt-3"><h4 className="font-medium">{kind==='internetTV'?'Internet i telewizja / Toya':expenseKinds[kind]}</h4>
    {rows.length?rows.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm">{row.description} · {row.paid?`Zapłacono ${money(row.amount)} · ${row.date}`:`Do potwierdzenia: ${money(row.amount)}`}</p><button className={button} disabled={busy} onClick={()=>edit(kind,row)}>{row.paid?'Popraw kwotę lub datę':'Wpisz kwotę i potwierdź'}</button></div>):<div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted-foreground">Nie wpisano płatności</p><button className={button} disabled={busy} onClick={()=>edit(kind)}>Wpisz zapłatę</button></div>}
   </div>;
  })}
  <button className={button} disabled={busy} onClick={()=>edit('otherOperating')}>Dodaj inną opłatę</button>
 </section>;
}
