import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {groupFacebookReposts} from './group-facebook-reposts.ts';
import {mobileImageAsset,visualCandidates} from './visual-reposts.ts';
import {EMPTY_FACEBOOK_INBOX_FILTERS,filterFacebookInbox,sortFacebookInbox} from './facebook-inbox.ts';
import type {FacebookWatcherListing} from './types.ts';
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/filtered-inbox-replay.json',import.meta.url),'utf8'));
const records=fixture.records as (FacebookWatcherListing&{index:number})[];
const group=(input:FacebookWatcherListing[])=>{const eligible=new Set(visualCandidates(input).map(r=>r.listingId));return groupFacebookReposts(sortFacebookInbox(input.map(r=>({...r,photoFingerprints:eligible.has(r.listingId)?r.photoFingerprints:[]})),'newest'));};
const pick=(indices:number[])=>indices.map(i=>records.find(r=>r.index===i)!);
test('full captured filtered inbox: 74 publications become 48 cards with every source and photo binding intact',()=>{
 const before=structuredClone(records);const filtered=filterFacebookInbox(records,'all',{...EMPTY_FACEBOOK_INBOX_FILTERS,...fixture.filters});assert.equal(filtered.length,74);assert.equal(fixture.beforeCards,60);
 const groups=group(filtered);assert.equal(groups.length,48);assert.equal(groups.length,fixture.expectedCards);
 const memberships=groups.map(g=>(g.relatedPosts??[{listingId:g.listingId}]).map(p=>p.listingId).sort());assert.deepEqual(memberships,fixture.expectedGroups);
 assert.deepEqual(memberships.flat().sort(),records.map(r=>r.listingId).sort());assert.deepEqual(records,before);
 for(const row of groups)assert.deepEqual(row.images,records.find(r=>r.listingId===row.listingId)!.images);
});
test('all reviewed missed families group by actual image evidence despite absent prices, rooms, integer area or profile post IDs',()=>{
 for(const family of [[16,18],[20,21,24],[22,25],[27,44,57],[37,38],[81,83],[82,84,87,89,90,58]]){const rows=pick(family);assert.equal(visualCandidates(rows).length,rows.length,JSON.stringify(family));const result=group(rows);assert.equal(result.length,1,JSON.stringify(family));assert.equal(result[0].relatedPosts?.length,rows.length);}
});
test('current and stale publications of the same photographed home keep the current primary card and both freshness labels',()=>{
 for(const rows of [pick([63,79]),pick([79,63])]){const result=groupFacebookReposts(rows);assert.equal(result.length,1);assert.equal(result[0].lifecycleStatus,'ACTIVE');assert.equal(result[0].listingId,pick([63])[0].listingId);assert.deepEqual(new Set(result[0].relatedPosts?.map(p=>p.lifecycleStatus)),new Set(['ACTIVE','STALE']));}
 assert.equal(groupFacebookReposts(pick([63,79]).map((r,i)=>i?{...r,lifecycleStatus:'ARCHIVED'}:r)).length,2);
});
test('known contradictory facts, separate CRM decisions and image-only snapshots stay separate',()=>{
 const [a,b]=pick([22,25]);for(const patch of [{area:42},{workflowStatus:'crm' as const},{street:'Inna ulica',city:'Warszawa'},{images:[],photoFingerprints:[]}]){const left=patch.street?{...a,street:'Piotrkowska',city:'Łódź'}:a;assert.equal(groupFacebookReposts([left,{...b,...patch}]).length,2,JSON.stringify(patch));}
 const unknown=pick([22,25]).map(r=>({...r,price:null,area:null,rooms:null,street:null,city:null,district:null,neighborhood:null}));assert.equal(visualCandidates(unknown).length,0);assert.equal(groupFacebookReposts(unknown).length,2);
 const wrong=pick([22,25]);wrong[1]={...wrong[1],photoFingerprints:wrong[1].photoFingerprints?.map(f=>({...f,assetHash:'0'.repeat(64)}))};assert.equal(groupFacebookReposts(wrong).length,2);
});
test('one missing field is not a conflicting value and is compared through shared visual keys',()=>{
 const [a,b]=pick([20,21]);for(const rows of [[{...a,price:200000},b],[{...a,area:null,price:200000},{...b,price:200000}]]){assert.equal(visualCandidates(rows).length,2);assert.equal(groupFacebookReposts(rows).length,1);}
});
test('numeric and opaque Facebook post paths share the same bounded content-addressed asset parser',()=>{
 const url=pick([81])[0].images[0];assert.ok(mobileImageAsset(url));assert.equal(mobileImageAsset(url.replace(/pfbid[^/]+\//,'invalid-post/')),null);assert.equal(mobileImageAsset(url.replace(/pfbid[^/]+\//,'pfbid'+'a'.repeat(121)+'/')),null);assert.equal(mobileImageAsset(url.replace('https:','http:')),null);
});
