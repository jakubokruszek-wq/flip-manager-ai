import points from './data/rcn-addresses.json' with { type: 'json' };
import { findLodzStreet, sameLodzStreet } from './street-catalog.ts';
type AddressPoint = { street: string; building: string; latitude: number; longitude: number };
export function locateRcnAddress(address: string): { latitude: number; longitude: number; label: string; precision: 'address' | 'street' } | null {
  const normalized = address.trim().replace(/^Łódź\s*[,;]?\s*/iu, '').replace(/[,;]?\s*Łódź$/iu, '').trim();
  const match = /^(.*?)\s+(\d+[a-zA-Z]?(?:[/-]\d+[a-zA-Z]?)?)$/.exec(normalized);
  const street = match ? match[1] : normalized;
  const official = findLodzStreet(street);
  const building = match?.[2].toLocaleLowerCase('pl');
  if (!building && official) return { latitude: official.latitude, longitude: official.longitude, label: `${official.name}, Łódź`, precision: 'street' };
  const addresses = (points.addresses as AddressPoint[]).filter(point => sameLodzStreet(point.street, street) && (!building || point.building.toLocaleLowerCase('pl') === building));
  if (!addresses.length) return null;
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  return { latitude: median(addresses.map(point => point.latitude)), longitude: median(addresses.map(point => point.longitude)), label: `${addresses[0].street}${building ? ` ${addresses[0].building}` : ''}, Łódź`, precision: building ? 'address' : 'street' };
}
