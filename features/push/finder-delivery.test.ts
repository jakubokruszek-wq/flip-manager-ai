import assert from "node:assert/strict";
import test,{mock} from "node:test";
import { parseFinderPushPreferences } from "./finder-top.ts";
import type { FilterResult } from "../flip-finder/results.ts";
mock.module("server-only",{defaultExport:{}});
mock.module("@/lib/supabase/admin",{namedExports:{createAdminClient:()=>{throw new Error("REAL_DB_FORBIDDEN");}}});
mock.module("@/features/flip-finder/server/filter-results",{namedExports:{getFilterResults:()=>{throw new Error("REAL_FINDER_FORBIDDEN");}}});
mock.module("./server.ts",{namedExports:{sendDevicePush:()=>{throw new Error("REAL_PUSH_FORBIDDEN");}}});
mock.module("./finder-store.ts",{namedExports:{finderPreferencesFromRow:(r:Record<string,unknown>)=>parseFinderPushPreferences({filterIds:r.filter_ids,dailyLimit:r.daily_limit,priceDrops:r.price_drops,dropPercent:r.drop_percent,notificationRule:r.notification_rule??"top"})}});
const { deliverFinderTopPush } = await import("./finder-delivery.ts");
const filterId="11111111-1111-4111-8111-111111111111";
const row={id:"22222222-2222-4222-8222-222222222222",isActive:true,decisionBucket:"MATCHED",lifecycleStatus:"ACTIVE",opportunityPriority:"TOP",opportunityScore:90,price:250000,area:40,estimatedProfit:55000,estimatedRoi:20,marketDiscountPct:20,economicsConfidence:"MEDIUM",dataConfidence:"HIGH",arvConfidence:"MEDIUM",compCount:6} as FilterResult;
function setup({role="operator",price=250000,fail=false,quota=false,preview=false,owners=["owner"],lifecycle="ACTIVE",sourceLifecycle="ACTIVE",bucket="MATCHED",manualDecision=null as string|null,rows=[row],spacing=false,notificationRule="top",area=40,building="blok",manualBuilding=null as string|null,scanning=false,facebookMetadata={listingIntent:"SELL_PROPERTY",priceQuality:{status:"VERIFIED",category:"SALE_PRICE",source:"POST_TEXT",conflict:false}}}={}){
 const subs=[{id:"owned-sub",user_id:"owner",endpoint:"https://fcm.googleapis.com/owned",p256dh:"key",auth:"auth",filter_ids:[filterId],daily_limit:3,price_drops:true,drop_percent:5,filter_cursor:0,next_check_at:new Date(0).toISOString(),notification_rule:notificationRule}];
 if(owners.length>1) subs.push(...owners.slice(1).map((user_id,index)=>({...subs[0],id:`sub-${index}`,user_id,endpoint:`https://fcm.googleapis.com/${user_id}`})));
 let clock=Date.now();
 const updates:Record<string,unknown>[]=[];
 const resultUsers: unknown[]=[];
 const sends:unknown[]=[];const rpc: Array<{name:string;args:Record<string,unknown>}>=[];
 const db={auth:{admin:{getUserById:async()=>({data:{user:{app_metadata:{role}}},error:null})}},from:(table:string)=>{
  let update=false;let changed:Record<string,unknown>={};let id:unknown;
  const chain={select(){return chain;},eq(key:string,value:unknown){if(key==="id")id=value;return chain;},lte(){return chain;},order(){return chain;},limit:async()=>({data:table==="listing_source_metadata"?[{metadata:facebookMetadata}]:subs.filter(s=>Date.parse(s.next_check_at)<=clock),error:null}),update(data:Record<string,unknown>){update=true;changed=data;updates.push(data);return chain;},maybeSingle:async()=>({data:table==="finder_building_type_confirmations"?(manualBuilding?{building_type:manualBuilding}:null):{price,area,building_type:building,title:"Mieszkanie",description:"",status:"active",lifecycle_status:lifecycle,manual_decision:manualDecision},error:null}),then(resolve:(value:unknown)=>void){if(update){const sub=subs.find(s=>s.id===id);if(sub)Object.assign(sub,changed);}resolve({data:update?null:table==="finder_push_subscriptions"?subs:null,error:null});}};return chain;
 },rpc:async(name:string,args:Record<string,unknown>)=>{rpc.push({name,args});return {data:name==="claim_finder_top_push"?[spacing?{kind:"spacing"}:quota?{kind:"limit"}:{event_id:"event",lease_token:"token",kind:"new"}]:true,error:null};}};
 const deps={database:()=>db,results:async(_filter:unknown,_archive:unknown,_now:unknown,user:unknown)=>{resultUsers.push(user);return {filter:{isActive:true},sourceScans:scanning?[{status:"running"}]:[],results:rows.map(item=>({...item,lifecycleStatus:sourceLifecycle,decisionBucket:bucket}) as FilterResult)};},blockSources:async(_db:unknown,_owner:unknown,_filters:unknown,candidates:unknown)=>candidates,send:async(...args:unknown[])=>{sends.push(args);if(fail)throw {statusCode:503};},now:()=>clock};
 return {deps:deps as unknown as Parameters<typeof deliverFinderTopPush>[0],sends,rpc,preview,resultUsers,updates,advance:(ms:number)=>{clock+=ms;}};
}
test("delivery targets the opted-in device and commits a sent event only after transport success",async()=>{
 const fixture=setup();const result=await deliverFinderTopPush(fixture.deps);assert.equal(result.sent,1);
 assert.equal((fixture.sends[0] as Array<{endpoint:string}>)[0].endpoint,"https://fcm.googleapis.com/owned");
 assert.equal(fixture.rpc.at(-1)?.args.p_success,true);
});
test("revoked operator, changed price and exhausted quota cannot send",async()=>{
 for(const options of [{role:"viewer"},{price:260000},{quota:true}]){const f=setup(options);const result=await deliverFinderTopPush(f.deps);assert.equal(result.sent,0);assert.equal(f.sends.length,0);}
});
test("network failure remains retryable rather than being marked sent",async()=>{
 const f=setup({fail:true});const result=await deliverFinderTopPush(f.deps);assert.equal(result.sent,0);assert.equal(result.failed,1);assert.equal(f.rpc.at(-1)?.args.p_success,false);assert.equal(f.rpc.at(-1)?.args.p_error_code,503);
});
test("preview deployments cannot deliver real notifications",async()=>{
 const previous=process.env.VERCEL_ENV;process.env.VERCEL_ENV="preview";try{const f=setup();assert.equal((await deliverFinderTopPush(f.deps)).checked,0);assert.equal(f.sends.length,0);}finally{if(previous===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=previous;}
});

test("per-operator manual identity groups are never shared through the filter cache",async()=>{
 const fixture=setup({owners:["owner","second-owner"]}); await deliverFinderTopPush(fixture.deps);
 assert.deepEqual(fixture.resultUsers,["owner","second-owner"]);
 assert.equal(fixture.sends.length,2);
});


test("persisted REVIEW cannot veto a current canonical MATCHED TOP opportunity",async()=>{
 const fixture=setup({lifecycle:"REVIEW",sourceLifecycle:"REVIEW"});
 const result=await deliverFinderTopPush(fixture.deps);
 assert.equal(result.candidates,1);assert.equal(result.sent,1);assert.equal(result.reconciledReview,1);
 assert.equal(fixture.rpc[0].name,"claim_finder_top_push");
});
test("genuine canonical review, fresh review downgrade, rejected and stale listings never notify",async()=>{
 for(const options of [
  {lifecycle:"REVIEW",sourceLifecycle:"REVIEW",bucket:"REVIEW"},
  {lifecycle:"REVIEW",sourceLifecycle:"ACTIVE"},
  {lifecycle:"STALE",sourceLifecycle:"REVIEW"},
  {lifecycle:"ARCHIVED",sourceLifecycle:"REVIEW"},
  {lifecycle:"REJECTED",sourceLifecycle:"REVIEW"},
  {lifecycle:"REVIEW",sourceLifecycle:"REVIEW",manualDecision:"REJECTED"},
 ]){
  const fixture=setup(options);const result=await deliverFinderTopPush(fixture.deps);
  assert.equal(result.sent,0,JSON.stringify(options));assert.equal(fixture.sends.length,0);assert.equal(fixture.rpc.length,0);
 }
});


test("a burst sends one TOP and durably rechecks the remaining opportunities after two minutes",async()=>{
 const fixture=setup({rows:[row,{...row,id:"33333333-3333-4333-8333-333333333333"}]});
 const first=await deliverFinderTopPush(fixture.deps);assert.equal(first.sent,1);assert.equal(fixture.sends.length,1);
 const saved=fixture.updates.at(-1)!;assert.equal(Date.parse(String(saved.next_check_at))-Date.parse(String(saved.last_checked_at)),120000);
 fixture.advance(60000);await deliverFinderTopPush(fixture.deps);assert.equal(fixture.sends.length,1,"minute tick does not rescan or send a device that is not due");assert.equal(fixture.resultUsers.length,1);
 fixture.advance(60001);await deliverFinderTopPush(fixture.deps);assert.equal(fixture.sends.length,2,"due candidates are re-evaluated, never sent through a sleep loop");assert.equal(fixture.resultUsers.length,2);
});
test("database spacing result defers the device without consuming a transport attempt",async()=>{
 const fixture=setup({spacing:true});const result=await deliverFinderTopPush(fixture.deps);
 assert.equal(result.spaced,1);assert.equal(fixture.sends.length,0);
 const saved=fixture.updates.at(-1)!;assert.equal(Date.parse(String(saved.next_check_at))-Date.parse(String(saved.last_checked_at)),120000);
});


const blockRow={...row,price:200000,source:"otodom",opportunityPriority:"MEDIUM",estimatedRoi:null,buildingQualification:{status:"confirmed",type:"blok",source:"structured",reason:"building_type_confirmed_structured"}} as FilterResult;
test("post-scan block rule uses price and confirmed building instead of TOP economics",async()=>{
 const fixture=setup({notificationRule:"block_6100",rows:[blockRow],price:200000});
 const result=await deliverFinderTopPush(fixture.deps);assert.equal(result.sent,1);
 assert.match((fixture.sends[0] as unknown[] as [{endpoint:string},{title:string}])[1].title,/Blok poniżej 6100/);
});
test("Watcher follows the same block rule and excludes untrusted price, unfinished scans and changed building evidence",async()=>{
 const facebook={...blockRow,source:"facebook"} as FilterResult;
 const good=setup({notificationRule:"block_6100",rows:[facebook],price:200000});assert.equal((await deliverFinderTopPush(good.deps)).sent,1);
 for(const extra of [{scanning:true},{building:"kamienica"},{facebookMetadata:{listingIntent:"SELL_PROPERTY",priceQuality:{status:"SUSPECT",category:"SALE_PRICE",source:"POST_TEXT",conflict:true}}}]){
  const fixture=setup({notificationRule:"block_6100",rows:[facebook],price:200000,...extra});assert.equal((await deliverFinderTopPush(fixture.deps)).sent,0);assert.equal(fixture.sends.length,0);
 }
});
