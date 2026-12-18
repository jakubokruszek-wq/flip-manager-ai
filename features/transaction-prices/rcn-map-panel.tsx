"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { apiFetch } from '@/lib/api-fetch';
import type { RcnAreaBand } from './districts';
import type { MapPrice, RcnMapData, RcnMapPoint } from './map-data';

const Canvas = dynamic(() => import('./rcn-map-canvas').then(module => module.RcnMapCanvas), { ssr: false, loading: () => <div className="min-h-[380px] rounded-2xl bg-muted p-5 text-sm">Uruchamianie mapy…</div> });
const money = (value: number) => value.toLocaleString('pl-PL', { style: 'currency', currency: 'PLN', maximumFractionDigits: 0 });
const date = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString('pl-PL');
const EMPTY: RcnMapPoint[] = [];

export function RcnMapPanel({ onOpenStreet }: { onOpenStreet: (street: string) => void }) {
  const [band, setBand] = useState<RcnAreaBand>('all');
  const [mode, setMode] = useState<MapPrice>('sell');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: RcnMapData; error?: string } | null>(null);
  const [selected, setSelected] = useState<RcnMapPoint[]>([]);
  const [view, setView] = useState({ count: 0, zoom: 12 });
  const details = useRef<HTMLDivElement>(null);
  const key = `${band}:${attempt}`;
  const current = result?.key === key ? result : null;
  const points = current?.data?.rows ?? EMPTY;
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    void apiFetch(`/api/price-radar/rcn/map?${new URLSearchParams({ area: band })}`, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : 'Nie udało się pobrać punktów RCN.');
      if (active) setResult({ key, data });
    }).catch(error => { if (active && !controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : 'Nie udało się pobrać punktów RCN.' }); });
    return () => { active = false; controller.abort(); };
  }, [band, key]);
  const pick = useCallback((rows: RcnMapPoint[]) => {
    setSelected(rows);
    requestAnimationFrame(() => details.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }, []);
  const updateView = useCallback((count: number, zoom: number) => setView({ count, zoom }), []);
  const visibleSelection = selected.filter(row => points.some(point => point.id === row.id));
  return <section aria-label="Mapa możliwych flipów RCN" className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4">
      <div className="min-w-0 flex-1 space-y-2 text-sm"><label htmlFor="rcn-map-price" className="block">Cena na mapie</label><select id="rcn-map-price" value={mode} onChange={event => setMode(event.target.value as MapPrice)} className="min-h-11 w-full rounded-xl border border-border bg-background px-3"><option value="sell">Cena odsprzedaży</option><option value="buy">Cena zakupu</option><option value="sqm">Odsprzedaż · zł/m²</option></select></div>
      <div className="min-w-0 flex-1 space-y-2 text-sm"><label htmlFor="rcn-map-area" className="block">Metraż na mapie</label><select id="rcn-map-area" value={band} onChange={event => { setSelected([]); setBand(event.target.value as RcnAreaBand); }} className="min-h-11 w-full rounded-xl border border-border bg-background px-3"><option value="all">Wszystkie metraże</option><option value="small">Poniżej 35 m²</option><option value="medium">35–49,99 m²</option><option value="large">50–69,99 m²</option><option value="extra">Od 70 m²</option></select></div>
    </div>
    <div className="space-y-1 text-sm" aria-live="polite">
      {!current ? <p role="status">Pobieranie punktów RCN…</p> : current.error ? <div role="alert"><p>{current.error}</p><button type="button" className="mt-2 min-h-11 rounded-xl border px-3" onClick={() => setAttempt(value => value + 1)}>Ponów pobieranie mapy</button></div>
        : <p><strong>{points.length} możliwych flipów</strong> · w widoku: {view.count}{!points.length ? ' · Brak transakcji dla wybranego metrażu.' : ''}</p>}
      <p className="text-xs leading-relaxed text-muted-foreground">Przybliż mapę palcami lub przyciskiem +. Skupiska rozdzielą się na budynki i transakcje. Ceny skupisk od 5 transakcji to mediany tej próbki; pojedynczy punkt pokazuje konkretną cenę.</p>
    </div>
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Canvas points={points} mode={mode} onPick={pick} onView={updateView} />
      <div ref={details} aria-label="Szczegóły punktu RCN" aria-live="polite" className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 xl:max-h-[650px] xl:overflow-y-auto">
        {!visibleSelection.length ? <div className="space-y-3"><p className="text-base font-semibold">Wybierz punkt na mapie</p><p className="text-sm leading-relaxed text-muted-foreground">Kliknij cenę, aby porównać zakup z odsprzedażą. Kliknięcie skupiska przybliży okolicę.</p><p className="text-xs text-muted-foreground">Gdy kilka transakcji ma tę samą lokalizację, pokażemy je razem.</p></div> : <>
          <div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold">{visibleSelection.length > 1 ? `${visibleSelection.length} transakcje w punkcie` : 'Możliwy flip · RCN'}</h2><button type="button" onClick={() => setSelected([])} aria-label="Zamknij szczegóły punktu" className="min-h-11 min-w-11 rounded-xl border border-border">×</button></div>
          {visibleSelection.map(row => <article key={row.id} className="space-y-3 rounded-xl border border-border p-3">
            <div><h3 className="break-words font-semibold">{row.street} {row.building}</h3><p className="mt-1 text-xs text-muted-foreground">{row.area.toLocaleString('pl-PL')} m²{row.district ? ` · ${row.district}` : ''} · rynek wtórny</p></div>
            <dl className="space-y-3 text-sm">
              <div><dt className="text-xs text-muted-foreground">Zakup · {date(row.buyDate)}</dt><dd className="mt-1 font-semibold">{money(row.buyPrice)} <span className="text-xs font-normal text-muted-foreground">· {money(row.buyPricePerM2)}/m²</span></dd></div>
              <div><dt className="text-xs text-muted-foreground">Odsprzedaż · {date(row.sellDate)}</dt><dd className="mt-1 font-semibold text-primary">{money(row.sellPrice)} <span className="text-xs font-normal text-muted-foreground">· {money(row.sellPricePerM2)}/m²</span></dd></div>
              <div><dt className="text-xs text-muted-foreground">Wzrost ceny</dt><dd className="mt-1 font-semibold">+{money(row.priceIncrease)} · +{row.priceIncreasePct.toLocaleString('pl-PL')}%</dd></div>
              <div><dt className="text-xs text-muted-foreground">Czas między transakcjami</dt><dd className="mt-1">{row.holdingDays} dni · około {row.approxMonths.toLocaleString('pl-PL')} mies.</dd></div>
            </dl>
            <button type="button" onClick={() => onOpenStreet(row.street)} className="min-h-11 w-full rounded-xl border border-border px-3 text-sm font-medium">Zobacz historię ulicy</button>
          </article>)}
          <p className="text-xs leading-relaxed text-muted-foreground">Wzrost ceny przed kosztami i podatkami. Dane RCN wskazują możliwy flip; nie potwierdzają remontu ani zysku netto.</p>
        </>}
      </div>
    </div>
    {current?.data ? <p className="text-xs leading-relaxed text-muted-foreground">Punkty lokalizacji z RCN; powiększenie podkładu nie zwiększa dokładności rejestru. Import: {new Date(current.data.importedAt).toLocaleDateString('pl-PL')}. Wersja rejestru: {current.data.latestRegistryVersion.slice(0, 10)}.{current.data.unlocatedCandidateCount > 0 ? ` Poza mapą: ${current.data.unlocatedCandidateCount} możliwych flipów bez jednoznacznej lokalizacji.` : ''}</p> : null}
  </section>;
}
