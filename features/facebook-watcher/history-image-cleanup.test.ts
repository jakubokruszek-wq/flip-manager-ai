import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
let storageFails=true,deleted=false,acknowledged=0,bucket='',applies:boolean[]=[];const cleanupArgs:Array<Record<string,unknown>>=[];
const db={rpc:async(name:string,args:Record<string,unknown>)=>{
 if(name==='history_storage_garbage_candidates')return{data:deleted?[]:[{path:'facebook/old/photo.jpg'}],error:null};
 if(name==='cleanup_listing_history'){cleanupArgs.push(args);applies.push(args.p_apply===true);return{data:{before:'2026-12-01T00:00:00+00:00',token:'a'.repeat(32),total:0,protectedCount:2,listingIds:[],protectedIds:[],reports:0,batches:0,applied:args.p_apply},error:null};}
 throw new Error('unexpected RPC');
},storage:{from:(name:string)=>{bucket=name;return{remove:async(paths:string[])=>{assert.deepEqual(paths,['facebook/old/photo.jpg']);if(storageFails)return{error:{message:'unavailable'}};deleted=true;return{error:null};}};}},from:(table:string)=>({delete:()=>({in:async(key:string,paths:string[])=>{assert.equal(table,'history_storage_garbage');assert.equal(key,'path');assert.equal(paths.length,1);acknowledged++;return{error:null};}})})};
mock.module(new URL('../../lib/supabase/admin.ts',import.meta.url).href,{namedExports:{createAdminClient:()=>db}});
const {removeHistoryImages,cleanupHistory,runHistoryRetention}=await import('./server/history-retention.ts');
test('failed physical file removal keeps the garbage receipt for a later successful retry',async()=>{
 await assert.rejects(()=>removeHistoryImages(),/HISTORY_IMAGE_CLEANUP_RETRY/);assert.equal(acknowledged,0);assert.equal(deleted,false);
 storageFails=false;assert.equal(await removeHistoryImages(),1);assert.equal(acknowledged,1);assert.equal(bucket,'facebook-watcher-images');assert.equal(await removeHistoryImages(),0);
});
test('database timestamps are canonicalized for the bound mobile acknowledgement and preview never removes files',async()=>{
 applies=[];const before='2026-12-01T00:00:00.000Z';const preview=await cleanupHistory({before,scope:'history'});assert.equal(preview.before,before);assert.deepEqual(applies,[false]);
 await cleanupHistory({before,scope:'history',apply:true,token:preview.token});assert.deepEqual(applies,[false,true]);
});
test('real Supabase transport acknowledges 200 long image paths within the proxy URL limit',async()=>{
 const {createClient}=await import('@supabase/supabase-js');
 const paths=Array.from({length:200},(_,i)=>`facebook/${String(i).padStart(36,'0')}/${'a'.repeat(74)}-${String(i).padStart(5,'0')}.jpg`);
 assert.equal(paths[0].length,130);
 let candidates=0,storageRequests=0,acks=0;const acknowledged:string[]=[];
 const client=createClient('https://fixture.invalid','fixture-only-key',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(input,init)=>{
  const url=new URL(String(input));
  if(url.pathname.endsWith('/rpc/history_storage_garbage_candidates'))return Response.json(candidates++===0?paths.map(path=>({path})):[]);
  if(url.pathname.endsWith('/object/facebook-watcher-images')){
   assert.equal(init?.method,'DELETE');assert.deepEqual(JSON.parse(String(init?.body)).prefixes,paths);storageRequests++;return Response.json(paths.map(name=>({name})));
  }
  assert.equal(url.pathname,'/rest/v1/history_storage_garbage');assert.equal(init?.method,'DELETE');
  assert.ok(url.href.length<6000,`acknowledgement URL too long: ${url.href.length}`);
  const values=url.searchParams.get('path');assert.ok(values);assert.ok(values.startsWith('in.('));acknowledged.push(...values.slice(4,-1).split(',').map(p=>p.replaceAll('"','')));acks++;return new Response(null,{status:204});
 }}});
 assert.equal(await removeHistoryImages(client),200);assert.equal(storageRequests,1);assert.equal(acks,8);assert.deepEqual(acknowledged,paths);
});

test('automatic history retention uses a 30-day cutoff and the same preview for physical deletion',async()=>{
 storageFails=false;deleted=true;cleanupArgs.length=0;
 const started=Date.now();const result=await runHistoryRetention();const finished=Date.now();
 assert.equal(result.retentionDays,30);
 assert.equal(cleanupArgs.length,2);
 const cutoff=Date.parse(String(cleanupArgs[0].p_before));
 assert.ok(cutoff>=started-30*86400000&&cutoff<=finished-30*86400000);
 assert.equal(cleanupArgs[1].p_before,cleanupArgs[0].p_before);
 assert.equal(cleanupArgs[0].p_apply,false);assert.equal(cleanupArgs[1].p_apply,true);
 assert.equal(cleanupArgs[1].p_expected,'a'.repeat(32));
});
