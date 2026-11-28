import catalog from './data/lodz-streets.json' with { type: 'json' };
import { normalizeRcnLocation } from './model.ts';
export type LodzStreet = { name: string; aliases: string[]; latitude: number; longitude: number };
export function streetKey(value: string): string { return normalizeRcnLocation(value).replace(/^(?:ulica|aleja|al\.|plac|pl\.)\s+/u, '').replace(/[.,]/g, '').replace(/\s+/g, ' ').trim(); }
const streets = catalog.streets as LodzStreet[];
const direct = new Map<string,LodzStreet[]>(); const aliases = new Map<string,LodzStreet[]>();
for(const street of streets){const key=streetKey(street.name);direct.set(key,[...(direct.get(key)??[]),street]);for(const alias of street.aliases){const key=streetKey(alias);aliases.set(key,[...(aliases.get(key)??[]),street]);}}
export function findLodzStreet(value: string): LodzStreet | null {
  const key=streetKey(value);const exact=direct.get(key);if(exact?.length===1)return exact[0];const found=aliases.get(key);return found?.length===1?found[0]:null;
}
export function sameLodzStreet(a:string,b:string):boolean {return streetKey(findLodzStreet(a)?.name??a)===streetKey(findLodzStreet(b)?.name??b);}
export function searchLodzStreets(query: string): Array<Pick<LodzStreet, 'name' | 'latitude' | 'longitude'>> {
  const key = streetKey(query); if (key.length < 2 || key.length > 100) return [];
  return (catalog.streets as LodzStreet[]).map(street => {
    const names = [street.name, ...street.aliases].map(streetKey);
    const score = Math.min(...names.map(name => name === key ? 0 : name.startsWith(key) ? 1 : name.split(' ').some(word => word.startsWith(key)) ? 2 : name.includes(key) ? 3 : 99));
    return { street, score };
  }).filter(item => item.score < 99).sort((a, b) => a.score - b.score || a.street.name.localeCompare(b.street.name, 'pl')).slice(0, 20).map(({street}) => ({name:street.name,latitude:street.latitude,longitude:street.longitude}));
}
export function streetCatalogMetadata() { return { sourceUrl: catalog.sourceUrl, importedAt: catalog.importedAt, count: catalog.streets.length }; }
