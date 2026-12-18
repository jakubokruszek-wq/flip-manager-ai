import { inAreaBand, type RcnAreaBand } from './districts.ts';
import type { RcnSnapshot, StoredRcnCandidate } from './snapshot-types.ts';

export type RcnMapPoint = StoredRcnCandidate;
export function rcnMapData(snapshot: RcnSnapshot, band: RcnAreaBand = 'all', now = new Date()) {
  const cutoff = new Date(now); cutoff.setUTCMonth(cutoff.getUTCMonth() - 24);
  const rows = snapshot.candidates.filter(row => row.strongSignal && row.buyMarket === 'secondary' && row.sellMarket === 'secondary'
    && row.sellDate >= cutoff.toISOString().slice(0, 10) && row.sellDate <= now.toISOString().slice(0, 10) && inAreaBand(row.area, band)
    && Number.isFinite(row.latitude) && Number.isFinite(row.longitude) && row.latitude >= 51.55 && row.latitude <= 51.95 && row.longitude >= 19.1 && row.longitude <= 19.8)
    .map(row => ({ id: row.id, street: row.street, building: row.building, area: row.area, buyDate: row.buyDate, sellDate: row.sellDate,
      buyPrice: row.buyPrice, sellPrice: row.sellPrice, buyPricePerM2: row.buyPricePerM2, sellPricePerM2: row.sellPricePerM2,
      holdingDays: row.holdingDays, approxMonths: row.approxMonths, priceIncrease: row.priceIncrease, priceIncreasePct: row.priceIncreasePct,
      strongSignal: row.strongSignal, buyMarket: row.buyMarket, sellMarket: row.sellMarket, latitude: row.latitude, longitude: row.longitude, district: row.district }));
  return { rows, areaBand: band, count: rows.length, importedAt: snapshot.importedAt, latestRegistryVersion: snapshot.latestRegistryVersion,
    sourceUrl: snapshot.sourceUrl, unlocatedCandidateCount: snapshot.unlocatedCandidateCount };
}
export type RcnMapData = ReturnType<typeof rcnMapData>;

export type MapPrice = 'buy' | 'sell' | 'sqm';
export const mapPrice = (point: RcnMapPoint, mode: MapPrice) => mode === 'buy' ? point.buyPrice : mode === 'sell' ? point.sellPrice : point.sellPricePerM2;
export function medianMapPrice(points: RcnMapPoint[], mode: MapPrice): number {
  const values = points.map(row => mapPrice(row, mode)).sort((a, b) => a - b), middle = Math.floor(values.length / 2);
  return values.length ? values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2 : 0;
}

/** Fixed world-pixel cells split progressively as the map zooms in. Never round
 * geographic coordinates or displace coincident transactions to invent addresses. */
export function groupMapPoints(points: RcnMapPoint[], project: (point: RcnMapPoint) => { x: number; y: number }, cellSize = 100): RcnMapPoint[][] {
  const groups = new Map<string, RcnMapPoint[]>();
  for (const point of points) {
    const pixel = project(point), key = `${Math.floor(pixel.x / cellSize)}:${Math.floor(pixel.y / cellSize)}`;
    const group = groups.get(key); if (group) group.push(point); else groups.set(key, [point]);
  }
  return [...groups.values()];
}
