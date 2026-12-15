'use client';
import {useState} from 'react';
export function ReportPrintButton() {
  const [notice,setNotice] = useState(''), [busy,setBusy] = useState(false);
  return <><button type="button" disabled={busy} className="min-h-12 rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground disabled:opacity-50" onClick={async () => {
    setBusy(true);setNotice('Przygotowuję zdjęcia do wydruku…');
    const images = [...document.querySelectorAll<HTMLImageElement>('.investment-report img')];
    const ready = await Promise.all(images.map(async img => {try { await Promise.race([img.decode(),new Promise((_,reject) => setTimeout(() => reject(Error('timeout')),20000))]);return img.naturalWidth>0;} catch {return false;}}));
    if (ready.some(v => !v)) {setNotice('Nie wczytały się wszystkie zdjęcia. Odśwież raport i spróbuj ponownie — nie utworzono niepełnego wydruku.');setBusy(false);return;}
    setNotice('W oknie drukowania wybierz „Zapisz jako PDF”.');setBusy(false);window.print();
  }}>{busy?'Przygotowywanie…':'Drukuj / zapisz PDF'}</button><p className="text-sm" role="status">{notice}</p></>;
}
