import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
let storageFails=true,deleted=false,acknowledged=0,bucket='',applies:boolean[]=[];
const db={rpc:async(name:string,args:Record<string,unknown>)=>{
 if(name==='history_storage_garbage_candidates')return{data:deleted?[]:[{path:'facebook/old/photo.jpg'}],error:null};
 if(name==='cleanup_listing_history'){applies.push(args.p_apply===true);return{data:{before:'2026-12-01T00:00:00+00:00',token:'a'.repeat(32),total:0,protectedCount:2,listingIds:[],protectedIds:[],reports:0,batches:0,applied:args.p_apply},error:null};}
 throw new Error('unexpected RPC');
},storage:{from:(name:string)=>{bucket=name;return{remove:async(paths:string[])=>{assert.deepEqual(paths,['facebook/old/photo.jpg']);if(storageFails)return{error:{message:'unavailable'}};deleted=true;return{error:null};}};}},from:(table:string)=>({delete:()=>({in:async(key:string,paths:string[])=>{assert.equal(table,'history_storage_garbage');assert.equal(key,'path');assert.equal(paths.length,1);acknowledged++;return{error:null};}})})};
mock.module(new URL('../../lib/supabase/admin.ts',import.meta.url).href,{namedExports:{createAdminClient:()=>db}});
const {removeHistoryImages,cleanupHistory}=await import('./server/history-retention.ts');
test('failed physical file removal keeps the garbage receipt for a later successful retry',async()=>{
 await assert.rejects(()=>removeHistoryImages(),/HISTORY_IMAGE_CLEANUP_RETRY/);assert.equal(acknowledged,0);assert.equal(deleted,false);
 storageFails=false;assert.equal(await removeHistoryImages(),1);assert.equal(acknowledged,1);assert.equal(bucket,'facebook-watcher-images');assert.equal(await removeHistoryImages(),0);
});
test('database timestamps are canonicalized for the bound mobile acknowledgement and preview never removes files',async()=>{
 applies=[];const before='2026-12-01T00:00:00.000Z';const preview=await cleanupHistory({before,scope:'history'});assert.equal(preview.before,before);assert.deepEqual(applies,[false]);
 await cleanupHistory({before,scope:'history',apply:true,token:preview.token});assert.deepEqual(applies,[false,true]);
});
