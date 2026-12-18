"use client";

import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './rcn-map.css';
import { groupMapPoints, medianMapPrice, type MapPrice, type RcnMapPoint } from './map-data';

type Runtime = { L: typeof Leaflet; map: Leaflet.Map; layer: Leaflet.LayerGroup; tiles: Leaflet.TileLayer };
export function RcnMapCanvas({ points, mode, onPick, onView }: {
  points: RcnMapPoint[]; mode: MapPrice; onPick: (points: RcnMapPoint[]) => void;
  onView: (count: number, zoom: number) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [error, setError] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  useEffect(() => {
    let active = true, map: Leaflet.Map | undefined, resize: ResizeObserver | undefined;
    void import('leaflet').then(L => {
      if (!active || !element.current) return;
      map = L.map(element.current, { center: [51.759, 19.456], zoom: 12, minZoom: 10, maxZoom: 19, maxBounds: [[51.5, 19.0], [52.0, 19.9]], maxBoundsViscosity: .8, scrollWheelZoom: true });
      L.control.zoom({ position: 'topright', zoomInTitle: 'Przybliż mapę', zoomOutTitle: 'Oddal mapę' }).addTo(map);
      map.zoomControl.remove();
      const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>' }).addTo(map);
      tiles.on('tileerror', () => { if (active) setTilesFailed(true); });
      const layer = L.layerGroup().addTo(map);
      resize = new ResizeObserver(() => map?.invalidateSize()); resize.observe(element.current);
      setRuntime({ L, map, layer, tiles });
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; resize?.disconnect(); map?.remove(); };
  }, []);
  useEffect(() => {
    if (!runtime) return;
    const { L, map, layer } = runtime;
    function draw() {
      layer.clearLayers();
      const visible = points.filter(point => map.getBounds().contains([point.latitude, point.longitude]));
      onView(visible.length, map.getZoom());
      const size = map.getZoom() < 15 ? 120 : 100;
      const groups = groupMapPoints(visible, point => map.project([point.latitude, point.longitude]), size);
      for (const group of groups) {
        const latitude = group.reduce((sum, point) => sum + point.latitude, 0) / group.length;
        const longitude = group.reduce((sum, point) => sum + point.longitude, 0) / group.length;
        const price = medianMapPrice(group, mode);
        const label = mode === 'sqm' ? `${Math.round(price).toLocaleString('pl-PL')} zł/m²` : `${Math.round(price / 1000).toLocaleString('pl-PL')} tys. zł`;
        const button = document.createElement('button'); button.type = 'button'; button.className = 'rcn-price-marker';
        button.textContent = group.length >= 5 ? `${group.length} · ${label}` : group.length > 1 ? `${group.length} flipy` : label;
        const address = `${group[0].street} ${group[0].building ?? ''}`.trim();
        const coincident = group.every(point => point.latitude === group[0].latitude && point.longitude === group[0].longitude);
        const opensGroup = group.length > 1 && coincident && map.getZoom() >= 16;
        button.setAttribute('aria-label', opensGroup ? `Transakcje ${address}, ${group.length} w jednym punkcie` : group.length > 1 ? `Przybliż ${group.length} transakcji w okolicy ${address}${group.length >= 5 ? `, mediana ${label}` : ''}` : `Transakcja ${address}, ${label}`);
        const marker = L.marker([latitude, longitude], { keyboard: false, icon: L.divIcon({ className: 'rcn-map-marker', html: button, iconSize: [110, 40], iconAnchor: [55, 20] }) }).addTo(layer);
        button.addEventListener('click', event => {
          event.stopPropagation();
          if (group.length > 1) {
            if (opensGroup) { onPick(group); return; }
            const bounds = L.latLngBounds(group.map(point => [point.latitude, point.longitude] as Leaflet.LatLngTuple));
            const nextZoom = Math.min(19, Math.max(map.getZoom() + 2, map.getBoundsZoom(bounds, false, L.point(90, 90))));
            if (map.getZoom() < 19 && nextZoom > map.getZoom()) { map.setView(bounds.getCenter(), nextZoom); return; }
          }
          onPick(group);
        });
        const tooltip = document.createElement('span'); tooltip.textContent = opensGroup ? `${group.length} transakcje w punkcie ${address}` : group.length > 1 ? `${group.length} możliwych flipów · kliknij, aby przybliżyć` : address;
        marker.bindTooltip(tooltip, { direction: 'top', offset: [0, -18] });
      }
    }
    map.on('moveend', draw); draw();
    return () => { map.off('moveend', draw); layer.clearLayers(); };
  }, [runtime, points, mode, onPick, onView]);
  return <div className="relative isolate min-w-0 overflow-hidden rounded-2xl border border-border">
    <div ref={element} aria-label="Interaktywna mapa transakcji RCN w Łodzi" className="rcn-map-canvas h-[55vh] min-h-[380px] max-h-[650px] w-full bg-muted" />
    {error ? <p role="alert" className="absolute inset-x-4 top-4 z-[450] rounded-xl bg-card p-3 text-sm">Nie udało się uruchomić mapy. Odśwież stronę i spróbuj ponownie.</p> : !runtime ? <p role="status" className="absolute inset-x-4 top-4 z-[450] rounded-xl bg-card p-3 text-sm">Uruchamianie mapy…</p> : null}
    {tilesFailed ? <div role="status" className="absolute inset-x-3 bottom-8 z-[450] rounded-lg bg-card/95 p-2 text-xs"><p>Podkład mapy jest niedostępny. Punkty RCN pozostają widoczne; sprawdź połączenie.</p><button type="button" className="mt-1 min-h-11 rounded-lg border px-3 font-medium" onClick={() => { setTilesFailed(false); runtime?.tiles.redraw(); }}>Ponów podkład mapy</button></div> : null}
    {runtime ? <button type="button" onClick={() => runtime.map.setView([51.759, 19.456], 12)} className="absolute left-3 top-3 z-[450] min-h-11 rounded-xl border border-border bg-card px-3 text-sm font-medium shadow-md">Cała Łódź</button> : null}
  </div>;
}
