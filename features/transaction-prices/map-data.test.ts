import assert from 'node:assert/strict';
import test from 'node:test';
import { groupMapPoints, medianMapPrice, rcnMapData } from './map-data.ts';
import type { RcnSnapshot, StoredRcnCandidate } from './snapshot-types.ts';
const now = new Date('2026-12-17T12:00:00Z');
const point: StoredRcnCandidate = { id: 'one', street: 'Tatrzańska', building: '94', area: 40, buyDate: '2025-11-12', sellDate: '2026-05-12', buyPrice: 200000, sellPrice: 300000, buyPricePerM2: 5000, sellPricePerM2: 7500, holdingDays: 181, approxMonths: 5.9, priceIncrease: 100000, priceIncreasePct: 50, strongSignal: true, buyMarket: 'secondary', sellMarket: 'secondary', latitude: 51.74, longitude: 19.49, district: 'Górna' };
const snapshot = (candidates: StoredRcnCandidate[]): RcnSnapshot => ({ schemaVersion: 1, importedAt: now.toISOString(), latestRegistryVersion: '2026-11-12', sourceUrl: 'https://nowa.mapa.lodz.pl/dla-profesjonalistow/', boundarySourceUrl: '', archiveCount: 14, observationCount: 32175, locatedCandidateCount: candidates.length, unlocatedCandidateCount: 1, candidates });
test('map publishes only dated, located, secondary-market strong pairs in the selected area band, with an explicit public projection', () => {
  const rows = [point, { ...point, id: 'weak', strongSignal: false }, { ...point, id: 'primary', buyMarket: 'primary' as const }, { ...point, id: 'old', sellDate: '2023-01-01' }, { ...point, id: 'future', sellDate: '2027-01-01' }, { ...point, id: 'foreign', latitude: 52.23 }, { ...point, id: 'missing', longitude: NaN }, { ...point, id: 'large', area: 80 }];
  const result = rcnMapData(snapshot(rows), 'medium', now); assert.equal(result.count, 1); assert.equal(result.rows[0].id, 'one'); assert.equal(result.rows[0].latitude, point.latitude);
  assert.equal(result.unlocatedCandidateCount, 1); assert.equal(rcnMapData(snapshot(rows), 'all', now).count, 2);
  const extra = { ...point, LOK_ID_LOKALU: 'private-unit-identity', arbitrary: 'unexpected' };
  assert(!JSON.stringify(rcnMapData(snapshot([extra]), 'all', now)).includes('private-unit-identity'));
  assert(!('arbitrary' in rcnMapData(snapshot([extra]), 'all', now).rows[0]));
});
test('zoom splits nearby transactions and never invents separate locations for coincident records', () => {
  const rows = [point, { ...point, id: 'near', longitude: 19.491 }, { ...point, id: 'same' }];
  const project = (zoom: number) => (row: StoredRcnCandidate) => ({ x: (row.longitude - 19.49) * 2 ** zoom, y: 0 });
  assert.deepEqual(groupMapPoints(rows, project(12)).map(group => group.length), [3]);
  const zoomed = groupMapPoints(rows, project(19)); assert.deepEqual(zoomed.map(group => group.length), [2, 1]);
  assert.equal(zoomed.flat().length, rows.length); assert.equal(new Set(zoomed.flat().map(row => row.id)).size, rows.length);
  assert.equal(rows[0].longitude, rows[2].longitude);
});
test('marker prices switch consistently between total buy, sale and sale per square metre', () => {
  const rows = [point, { ...point, buyPrice: 400000, sellPrice: 500000, sellPricePerM2: 12500 }];
  assert.equal(medianMapPrice(rows, 'buy'), 300000); assert.equal(medianMapPrice(rows, 'sell'), 400000); assert.equal(medianMapPrice(rows, 'sqm'), 10000);
});
