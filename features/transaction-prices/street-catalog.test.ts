import assert from 'node:assert/strict';
import test from 'node:test';
import catalog from './data/lodz-streets.json' with { type:'json' };
import points from './data/rcn-addresses.json' with { type:'json' };
import { searchLodzStreets, findLodzStreet, streetCatalogMetadata, sameLodzStreet } from './street-catalog.ts';
import { locateRcnAddress } from './geocode.ts';
import { validCenter } from './geo.ts';
test('official full-name and alias search handles fragments and missing Polish accents',()=>{
 assert(streetCatalogMetadata().count>2000);
 assert(searchLodzStreets('tatrz').some(s=>s.name==='Tatrzańska'));
 assert(searchLodzStreets('Miarki').some(s=>s.name==='Karola Miarki'));
 assert(searchLodzStreets('zerom').some(s=>s.name.includes('Żeromskiego')));
 assert(findLodzStreet('ul. Tatrzanska'));
 assert.equal(searchLodzStreets('x').length,0);assert.equal(searchLodzStreets('zzzzzzzzzznieistniejaca').length,0);assert(searchLodzStreets('owa').length<=20);
});
test('a located street without any recorded RCN building still gets its official map point',()=>{
 const recorded=new Set(points.addresses.map(p=>findLodzStreet(p.street)?.name??p.street));
 const candidate=catalog.streets.find(s=>!recorded.has(s.name));
 assert(candidate,'fixture must demonstrate source-independent street coverage');
 const center=locateRcnAddress(candidate.name);assert(center);assert.equal(center.precision,'street');assert.equal(center.latitude,candidate.latitude);assert.equal(center.longitude,candidate.longitude);assert(validCenter({...center,radiusMeters:1000}));
});
test('house number remains exact: unknown building never silently becomes a street point',()=>{
 const street=locateRcnAddress('Tatrzańska');const house=locateRcnAddress('Tatrzańska 94');assert(street&&house);assert.equal(house.precision,'address');
 assert.equal(locateRcnAddress('Tatrzańska 999999'),null);
 assert.equal(locateRcnAddress('Nieistniejąca ulica bez danych'),null);
});

test('Opalowa and Opałowa are distinct streets even though accent-free suggestions match both',()=>{
 const opalowa=findLodzStreet('Opalowa');const opal=findLodzStreet('Opałowa');assert(opalowa&&opal);assert.equal(opalowa.name,'Opalowa');assert.equal(opal.name,'Opałowa');assert(!sameLodzStreet('Opalowa','Opałowa'));assert(opalowa.latitude!==opal.latitude||opalowa.longitude!==opal.longitude);
 assert(searchLodzStreets('opalowa').some(s=>s.name==='Opałowa'));
});
