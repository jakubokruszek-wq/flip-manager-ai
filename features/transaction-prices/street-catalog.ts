import catalog from './data/lodz-streets.json' with { type: 'json' };
import { normalizeRcnLocation, normalizeRcnStreet } from './model.ts';
export type LodzStreet = { name: string; aliases: string[]; latitude: number; longitude: number };
export function streetKey(value: string): string { return normalizeRcnLocation(value).replace(/^(?:ulica|aleja|al\.|plac|pl\.)\s+/u, '').replace(/[.,]/g, '').replace(/\s+/g, ' ').trim(); }
const streets = catalog.streets as LodzStreet[];
const exactKey=(value:string)=>normalizeRcnStreet(value).toLocaleLowerCase('pl').replace(/[.,]/g,'').replace(/\s+/g,' ').trim();
const direct = new Map<string,LodzStreet[]>(); const aliases = new Map<string,LodzStreet[]>();
const folded = new Map<string,LodzStreet[]>(); const foldedAliases = new Map<string,LodzStreet[]>();
function add(map:Map<string,LodzStreet[]>,key:string,street:LodzStreet){const values=map.get(key)??[];if(!values.includes(street))map.set(key,[...values,street]);}
for(const street of streets){add(direct,exactKey(street.name),street);add(folded,streetKey(street.name),street);for(const alias of street.aliases){add(aliases,exactKey(alias),street);add(foldedAliases,streetKey(alias),street);}}
export function findLodzStreet(value: string): LodzStreet | null {
  for(const [map,key]of [[direct,exactKey(value)],[aliases,exactKey(value)],[folded,streetKey(value)],[foldedAliases,streetKey(value)]] as const){const found=map.get(key);if(found?.length===1)return found[0];if(found&&found.length>1)return null;}
  return null;
}
export function sameLodzStreet(a:string,b:string):boolean {return exactKey(findLodzStreet(a)?.name??a)===exactKey(findLodzStreet(b)?.name??b);}
export function searchLodzStreets(query: string): Array<Pick<LodzStreet, 'name' | 'latitude' | 'longitude'>> {
  const key = streetKey(query); if (key.length < 2 || key.length > 100) return [];
  return (catalog.streets as LodzStreet[]).map(street => {
    const names = [street.name, ...street.aliases].map(streetKey);
    const score = Math.min(...names.map(name => name === key ? 0 : name.startsWith(key) ? 1 : name.split(' ').some(word => word.startsWith(key)) ? 2 : name.includes(key) ? 3 : 99));
    return { street, score };
  }).filter(item => item.score < 99).sort((a, b) => a.score - b.score || a.street.name.localeCompare(b.street.name, 'pl')).slice(0, 20).map(({street}) => ({name:street.name,latitude:street.latitude,longitude:street.longitude}));
}
export function streetCatalogMetadata() { return { sourceUrl: catalog.sourceUrl, importedAt: catalog.importedAt, count: catalog.streets.length }; }
