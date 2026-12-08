import assert from "node:assert/strict";
import test from "node:test";
import { loadVisualReposts } from "./load-visual-reposts.ts";
import type { PhotoFingerprint } from "./visual-reposts.ts";
const candidates=Array.from({length:8},(_,i)=>({id:String(i),assets:[String(i+1).repeat(64)]}));
const proof=(assetHash:string):PhotoFingerprint=>({assetHash,dhash:"c3a9f0cd23b831af",ahash:"aa093ddcf0e2ce33",mean:[155,143,132],detail:48,aspect:1.3});
const success=(ids:string[])=>Response.json({results:ids.map(id=>({listingId:id,fingerprints:[proof(candidates[Number(id)].assets[0])]}))});
const idsFrom=(init?:RequestInit)=>JSON.parse(String(init?.body)).ids as string[];
test("a failed first batch is bounded and later offers still receive fingerprints",async()=>{
 const calls:string[][]=[];const updates:Record<string,PhotoFingerprint[]>[]=[];
 const result=await loadVisualReposts(candidates,new AbortController().signal,r=>updates.push(r),async(_url,init)=>{
  const ids=idsFrom(init);calls.push(ids);return ids.includes("0")?new Response("unavailable",{status:503}):success(ids);
 });
 assert.equal(calls.length,3);assert.deepEqual(calls[0],calls[1]);assert.equal(result.unread,4);assert.equal(result.completed,8);assert.deepEqual(Object.keys(updates[1]),["4","5","6","7"]);
});
test("a transient network failure retries successfully without dropping the batch",async()=>{
 let calls=0;const results:Record<string,PhotoFingerprint[]>={};
 const done=await loadVisualReposts(candidates,new AbortController().signal,r=>Object.assign(results,r),async(_url,init)=>{if(++calls===1)throw Error("offline");return success(idsFrom(init));});
 assert.equal(calls,3);assert.equal(done.unread,0);assert.equal(Object.keys(results).length,8);
});
test("an empty or unbound image response retries only missing cards and is not accepted as evidence",async()=>{
 const calls:string[][]=[];
 const done=await loadVisualReposts(candidates.slice(0,4),new AbortController().signal,()=>{},async(_url,init)=>{
  const ids=idsFrom(init);calls.push(ids);
  if(calls.length===1)return Response.json({results:[{listingId:"0",fingerprints:[proof(candidates[0].assets[0])]},{listingId:"1",fingerprints:[]},{listingId:"2",fingerprints:[proof("f".repeat(64))]}]});
  return success(ids);
 });
 assert.deepEqual(calls[1],["1","2","3"]);assert.equal(done.unread,0);
});
test("cancelling the comparison prevents retry and subsequent batches",async()=>{
 const controller=new AbortController();let calls=0,updates=0;
 await assert.rejects(loadVisualReposts(candidates,controller.signal,()=>updates++,async()=>{calls++;controller.abort();throw Error("cancelled");}),{name:"AbortError"});
 assert.equal(calls,1);assert.equal(updates,0);
});
