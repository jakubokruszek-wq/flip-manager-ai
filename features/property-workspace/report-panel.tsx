/* eslint-disable @next/next/no-img-element -- Private images use authenticated preview routes. */
'use client';
import {useState} from 'react';
import {fileCategories, type Workspace, type WorkspaceFile} from './model';
import {emptyReport, type InvestmentReport} from './report-data';
import {InvestmentReportView, type ReportProperty} from './investment-report';
import {Field, Section, inputClass} from './ui';
export function ReportPanel({data,property,files,change,onOpen}: {data: Workspace; property: ReportProperty; files: WorkspaceFile[]; change: (patch: Partial<Workspace>) => void; onOpen: () => void}) {
  const r = data.report ?? emptyReport(), [date,setDate] = useState(''), [title,setTitle] = useState('');
  const update = (patch: Partial<InvestmentReport>) => change({report: {...r,...patch}});
  const images = files.filter(f => ['before','during','after'].includes(f.category) && f.mime.startsWith('image/'));
  return <>
    <Section title="Raport inwestycji — ustawienia">
      <p className="text-sm text-muted-foreground">Raport korzysta z cen, budżetu i faktur tej inwestycji. Zapisz opis prac, etapy i wybierz zdjęcia. Akty, faktury i dane kontaktowe nie są dołączane.</p>
      <button type="button" className="min-h-12 rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground" onClick={onOpen}>Zapisz i otwórz raport do PDF</button>
      <p className="text-sm text-muted-foreground">W widoku raportu wybierz „Drukuj / zapisz PDF”, a następnie „Zapisz jako PDF” w oknie drukowania.</p>
      <Field label="Zakres prac w raporcie"><textarea rows={5} maxLength={4000} className={inputClass} value={r.scope} onChange={e => update({scope:e.target.value})}/></Field>
      <Field label="Co poszło inaczej i wnioski do kolejnych inwestycji"><textarea rows={5} maxLength={6000} className={inputClass} value={r.lessons} onChange={e => update({lessons:e.target.value})}/></Field>
      <label className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" checked={r.costsComplete} onChange={e => update({costsComplete:e.target.checked})}/><span>Sprawdziłem koszty zakupu, remontu, wyposażenia, utrzymania, finansowania i sprzedaży. Zapisane koszty są kompletne na dzień raportu.</span></label>
      <details><summary className="min-h-11 cursor-pointer font-semibold">Etapy na osi czasu ({r.milestones.length})</summary><div className="space-y-3">
        <p className="text-sm">Zakup i sprzedaż dodają się z zapisanych dat. Tutaj dodasz np. początek remontu, sesję zdjęciową i pierwsze ogłoszenie.</p>
        <Field label="Data etapu raportu"><input type="date" className={inputClass} value={date} onChange={e => setDate(e.target.value)}/></Field>
        <Field label="Opis etapu raportu"><input maxLength={150} className={inputClass} value={title} onChange={e => setTitle(e.target.value)}/></Field>
        <button type="button" disabled={!date || !title.trim() || r.milestones.length >= 40} className="min-h-11 rounded-xl border px-4 py-2 disabled:opacity-50" onClick={() => {update({milestones:[...r.milestones,{date,title:title.trim()}]});setDate('');setTitle('');}}>Dodaj etap do raportu</button>
        {r.milestones.map((m,i) => <div key={i} className="flex items-center justify-between gap-3 rounded-xl border p-3"><p className="text-sm">{m.date} · {m.title}</p><button type="button" className="min-h-11 shrink-0 underline" aria-label={`Usuń etap ${m.title}`} onClick={() => update({milestones:r.milestones.filter((_,index) => index !== i)})}>Usuń</button></div>)}
      </div></details>
      <details><summary className="min-h-11 cursor-pointer font-semibold">Zdjęcie główne i zdjęcia do raportu</summary><div className="space-y-3">
        <p className="text-sm">Wybierz do 60 zdjęć z kategorii „Przed”, „W trakcie” i „Po remoncie”. Zdjęcie główne wyświetli się na okładce.</p>
        <button type="button" className="min-h-11 rounded-xl border px-4 py-2" onClick={() => update({photoIds:images.slice(0,60).map(f => f.id)})}>Wybierz zdjęcia etapów (maks. 60)</button>
        <button type="button" className="ml-2 min-h-11 underline" onClick={() => update({photoIds:[],coverId:null})}>Wyczyść wybór zdjęć</button>
        {!images.length ? <p className="text-sm">Dodaj zdjęcia w „Zdjęcia i dokumenty” i przypisz im etap remontu.</p> : null}
        <div className="grid gap-3 sm:grid-cols-2">{images.map(f => <div key={f.id} className="min-w-0 space-y-2 rounded-xl border p-3"><img src={`/api/properties/${property.id}/files/${f.id}/preview`} alt={f.name} loading="lazy" className="aspect-[4/3] w-full rounded-lg object-cover"/><p className="break-words text-sm">{f.name} · {fileCategories[f.category]}</p><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={r.photoIds.includes(f.id)} disabled={!r.photoIds.includes(f.id) && r.photoIds.length >= 60} onChange={e => update({photoIds:e.target.checked ? [...r.photoIds,f.id] : r.photoIds.filter(id => id !== f.id)})}/>Dołącz zdjęcie {f.name}</label><button type="button" aria-pressed={r.coverId===f.id} className="min-h-11 rounded-xl border px-3 py-2 text-sm" onClick={() => update({coverId:r.coverId===f.id?null:f.id})}>{r.coverId===f.id?'Zdjęcie główne — usuń z okładki':'Ustaw jako zdjęcie główne'}</button></div>)}</div>
      </div></details>
    </Section>
    <InvestmentReportView data={data} property={property} files={files}/>
  </>;
}
