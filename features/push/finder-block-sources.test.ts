import assert from 'node:assert/strict';
import test from 'node:test';
import {readUnifiedBlockCandidates} from './finder-block-sources.ts';
import {finderBlockCandidates} from './finder-blocks.ts';
import type {FilterResult} from '../flip-finder/results.ts';
const now=Date.now(),id='11111111-1111-4111-8111-111111111111';
function fixture(building:string|null='blok',trusted=true){
 const tables:Record<string,Record<string,unknown>[]>={listings:[{id,source:'facebook',status:'active',lifecycle_status:'ACTIVE',title:'Mieszkanie na sprzedaż',description:'Dostępne mieszkanie',price:200000,area:40,rooms:2,building_type:building,last_seen_at:new Date(now).toISOString(),first_seen_at:new Date(now).toISOString(),original_url:'https://facebook.com/groups/123/posts/456',cross_source_identity:'canonical_unit_id:flat-1',city:'Łódź',images:[]}],listing_source_metadata:[{listing_id:id,source:'facebook',collected_at:new Date(now).toISOString(),source_post_url:'https://facebook.com/groups/123/posts/456',metadata:{listingIntent:'SELL_PROPERTY',priceQuality:{status:trusted?'VERIFIED':'SUSPECT',source:'POST_TEXT',category:'SALE_PRICE',conflict:false}}}],finder_building_type_confirmations:[],finder_listing_identity_groups:[],finder_listing_identity_decisions:[]};
 const calls:Record<string,unknown>[]=[];
 const db={from:(table:string)=>{const filters:Record<string,unknown>={};let many:Record<string,unknown[]>={};const query={select(){return query;},eq(k:string,v:unknown){filters[k]=v;return query;},in(k:string,v:unknown[]){many={...many,[k]:v};return query;},order(){return query;},limit(){return query;},then(resolve:(v:unknown)=>unknown){calls.push({table,...filters});return Promise.resolve({data:(tables[table]??[]).filter(r=>Object.entries(filters).every(([k,v])=>r[k]===v)&&Object.entries(many).every(([k,v])=>v.includes(r[k]))),error:null}).then(resolve);}};return query;}};
 return {db:db as unknown as Parameters<typeof readUnifiedBlockCandidates>[0],calls};
}
test('Watcher listings outside Finder memberships are included using their own verified data',async()=>{
 const f=fixture();const results=await readUnifiedBlockCandidates(f.db,'owner',['filter'],[],now);
 assert.equal(results.length,1);assert.equal(results[0].row.source,'facebook');assert.ok(results[0].aliases.includes(`listing:${id}`));
 assert.ok(f.calls.some(c=>c.table==='finder_listing_identity_groups'&&c.owner_id==='owner'));
});
test('shared confirmed property identity is notified once across Finder and Watcher; unknown blocks and suspect prices never notify',async()=>{
 const f=fixture();
 const portal={id:'22222222-2222-4222-8222-222222222222',source:'otodom',title:'Mieszkanie na sprzedaż',description:'Dostępne mieszkanie',originalUrl:'https://otodom.pl/pl/oferta/flat',price:200000,area:40,rooms:2,city:'Łódź',isActive:true,lifecycleStatus:'ACTIVE',decisionBucket:'MATCHED',crossSourceIdentity:'canonical_unit_id:flat-1',buildingQualification:{status:'confirmed',type:'blok',source:'structured',reason:'building_type_confirmed_structured'}} as FilterResult;
 const results=await readUnifiedBlockCandidates(f.db,'owner',['filter'],finderBlockCandidates([portal],'filter'),now);
 assert.equal(results.length,1);assert.ok(results[0].aliases.includes(`listing:${id}`));assert.ok(results[0].aliases.includes(`listing:${portal.id}`));
 for(const invalid of [fixture(null),fixture('blok',false)])assert.equal((await readUnifiedBlockCandidates(invalid.db,'owner',['filter'],[],now)).length,0);
});
