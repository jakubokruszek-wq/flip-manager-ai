'use client';
import Link from 'next/link';
import {useState} from 'react';
import {money,type Workspace} from './model';
import {flipResult} from './result-model';
export function CompletedResults({items}:{items:{id:string;name:string;data:Workspace}[]}){
 const [year,setYear]=useState('all');const sold=items.filter(i=>i.data.stage==='sold');
 const years=[...new Set(sold.map(i=>i.data.saleDate.slice(0,4)).filter(Boolean))].sort().reverse();
 const filtered=sold.filter(i=>year==='all'||i.data.saleDate.startsWith(year)),valid=filtered.map(i=>flipResult(i.data)).filter(r=>r.actualProfit!==null&&r.cost!==null);
 const profit=valid.reduce((sum,r)=>sum+r.actualProfit!,0),capital=valid.reduce((sum,r)=>sum+r.cost!,0);
 const annual=valid.filter(r=>r.days!==null&&r.days>0&&r.cost!>0),exposure=annual.reduce((sum,r)=>sum+r.cost!*r.days!/365,0);
 return <section className="ui-card space-y-4 p-4 sm:p-6" aria-label="Wyniki zakończonych flipów"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">Zakończone flipy</h2><label className="text-sm">Rok sprzedaży<select aria-label="Rok sprzedaży" className="ml-2 min-h-11 rounded-xl border bg-background p-2" value={year} onChange={e=>setYear(e.target.value)}><option value="all">Od początku</option>{years.map(y=><option key={y}>{y}</option>)}</select></label></div>
 {!filtered.length?<p className="text-sm text-muted-foreground">Po oznaczeniu inwestycji jako sprzedanej zobaczysz tu porównanie wyniku z planem.</p>:<><div className="grid grid-cols-2 gap-3"><div><p>Sprzedane mieszkania</p><strong>{filtered.length}</strong></div><div><p>Łączny wynik po wpisanych kosztach</p><strong>{valid.length?money(profit):'—'}</strong></div><div><p>Łączna stopa zwrotu</p><strong>{capital>0?`${(profit/capital*100).toFixed(1)}%`:'—'}</strong></div><div><p>Roczna stopa zwrotu (ważona kapitałem i czasem)</p><strong>{exposure>0?`${(annual.reduce((s,r)=>s+r.actualProfit!,0)/exposure*100).toFixed(1)}%`:'—'}</strong></div></div>{valid.length<filtered.length?<p role="status">Część inwestycji ma niepełne dane ceny sprzedaży lub kosztu; nie są doliczane do wyniku.</p>:null}<div className="space-y-3">{filtered.map(i=>{const r=flipResult(i.data);return <Link key={i.id} href={`/investments/${i.id}`} className="block rounded-xl border p-4"><h3 className="font-semibold">{i.name}</h3><p className="text-sm">Sprzedaż: {i.data.saleDate} · wynik: {money(r.actualProfit)}</p><p className="text-sm text-muted-foreground">Plan: {money(r.plannedProfit)} · różnica: {money(r.profitVariance)} · czas: {r.days===null?'—':`${r.days} dni`}</p></Link>;})}</div><p className="text-xs text-muted-foreground">Wynik obejmuje wpisane koszty wraz z zobowiązaniami. Podatek uwzględniony tylko, jeśli został wpisany jako koszt. Stopa roczna pomija pozycje bez dodatniego czasu trwania; stanowi porównanie historyczne.</p></>}
 </section>;
}
