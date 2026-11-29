import assert from 'node:assert/strict';
import test,{mock} from 'node:test';
import {emptyRental} from './model.ts';
const id='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222',cover='33333333-3333-4333-8333-333333333333';
let allowed=false,writes=0;
mock.module('@/lib/supabase/admin',{namedExports:{createAdminClient:()=>({from:(table:string)=>{const filters:Record<string,unknown>={};const q={select:()=>q,eq:(key:string,value:unknown)=>{filters[key]=value;return q;},update:()=>{writes++;return q;},maybeSingle:async()=>{if(table==='rental_files'){assert.deepEqual(filters,{id:cover,rental_id:id,owner_id:owner});return{data:allowed?{id:cover,mime:'image/jpeg'}:null,error:null};}assert.deepEqual(filters,{owner_id:owner,id,version:1});return{data:{id,version:2},error:null};}};return q;}})}});
const {saveRental}=await import('./server.ts');
test('cover must be an image owned by this user in this rental before any write',async()=>{const r={...emptyRental(),name:'Miarki',coverFileId:cover};await assert.rejects(saveRental(owner,id,r,1),/Wybierz zdjęcie z tego mieszkania/);assert.equal(writes,0);allowed=true;assert.equal((await saveRental(owner,id,r,1)).version,2);assert.equal(writes,1);});
