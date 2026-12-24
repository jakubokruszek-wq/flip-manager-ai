import assert from 'node:assert/strict';
import test from 'node:test';
import {finderBlockCandidates,finderBlockPayload,isConfirmedBlockBargain,trustedFacebookSaleMetadata} from './finder-blocks.ts';
import {parseFinderPushPreferences} from './finder-top.ts';
import type {FilterResult} from '../flip-finder/results.ts';
const row={id:'11111111-1111-4111-8111-111111111111',source:'otodom',price:243999,area:40,isActive:true,decisionBucket:'REVIEW',lifecycleStatus:'REVIEW',buildingQualification:{status:'confirmed',type:'blok',source:'structured',reason:'building_type_confirmed_structured'}} as FilterResult;
test('strict 6100 boundary and confirmed block apply equally to Finder and Watcher without ROI or TOP score',()=>{
 for(const source of ['otodom','facebook'])assert.equal(isConfirmedBlockBargain({...row,source} as FilterResult),true);
 for(const change of [{price:244000},{price:244001},{area:null},{area:0},{price:null},{isActive:false},{manualDecision:'REJECTED'},{lifecycleStatus:'STALE'},{verificationStale:true},{sourceConflict:true},{buildingQualification:undefined},{buildingQualification:{status:'needs_verification',type:'blok',source:'structured'}},{buildingQualification:{status:'confirmed',type:'kamienica',source:'structured'}}])assert.equal(isConfirmedBlockBargain({...row,...change} as FilterResult),false,JSON.stringify(change));
 assert.equal(isConfirmedBlockBargain({...row,buildingQualification:{status:'confirmed',type:'blok',source:'operator',reason:'building_type_confirmed_operator'}}),true);
 const candidate=finderBlockCandidates([{...row,identityGroupId:'same-flat',linkedListings:[{id:'copy'}]} as FilterResult],'filter')[0];
 assert.ok(candidate.aliases.includes('group:same-flat'));assert.ok(candidate.aliases.includes('listing:copy'));
 assert.equal(finderBlockPayload(candidate,'event').data.url,`/deals/${row.id}`);
});
test('Watcher rejects rent, OCR-only price, missing reliability and contradictory amounts',()=>{
 const valid={listingIntent:'SELL_PROPERTY',priceQuality:{status:'VERIFIED',category:'SALE_PRICE',source:'POST_TEXT',conflict:false}};
 assert.equal(trustedFacebookSaleMetadata(valid),true);
 for(const value of [null,{}, {...valid,propertyType:'GARAGE'},{...valid,workflowStatus:'rejected'},{...valid,listingIntent:'RENT_OFFER'},{...valid,priceQuality:{...valid.priceQuality,status:'SUSPECT'}},{...valid,priceQuality:{...valid.priceQuality,source:'IMAGE_OCR'}},{...valid,priceQuality:{...valid.priceQuality,conflict:true}}])assert.equal(trustedFacebookSaleMetadata(value),false);
 assert.equal(parseFinderPushPreferences({filterIds:['11111111-1111-4111-8111-111111111111'],notificationRule:'block_6100'}).notificationRule,'block_6100');
 assert.throws(()=>parseFinderPushPreferences({filterIds:['11111111-1111-4111-8111-111111111111'],notificationRule:'guess'}));
});
