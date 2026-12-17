import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
let authorized=true,operator=true,fail='',calls:Array<Record<string,unknown>>=[];
const device='11111111-1111-4111-8111-111111111111';
class AuthError extends Error{status=401;}
mock.module(new URL('../collector/device-auth.ts',import.meta.url).href,{namedExports:{CollectorAuthError:AuthError,authenticateCollectorDevice:async(token:string)=>{if(!authorized||token!=='paired')throw new AuthError();return{id:device};}}});
mock.module(new URL('../auth/operator.ts',import.meta.url).href,{namedExports:{requireOperator:async()=>{if(!operator)throw new Error('login');},operatorAuthorizationResponse:()=>Response.json({code:'AUTH_REQUIRED'},{status:401})}});
mock.module(new URL('../../lib/supabase/admin.ts',import.meta.url).href,{namedExports:{createAdminClient:()=>({rpc:async()=>({data:[],error:null})})}});
mock.module(new URL('./server/history-retention.ts',import.meta.url).href,{namedExports:{HISTORY_RETENTION_DAYS:14,runHistoryRetention:async()=>({retentionDays:14,deleted:1}),cleanupHistory:async(input:Record<string,unknown>)=>{calls.push(input);if(fail)throw new Error(fail);return{before:input.before,token:'a'.repeat(32),total:1,protectedCount:2,reports:3,applied:input.apply===true};}}});
const mobile=await import('../../app/api/collector/facebook/mobile/history/route.ts');
const manager=await import('../../app/api/history/cleanup/route.ts');
const cron=await import('../../app/api/jobs/history-retention/route.ts');
const before='2026-12-01T00:00:00.000Z';
function mobileRequest(body:unknown,token='paired'){return new Request('https://manager.test/api/collector/facebook/mobile/history',{method:'DELETE',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});}
test('mobile deletion requires pairing and always binds scope to authenticated device',async()=>{
 calls=[];authorized=false;assert.equal((await mobile.DELETE(mobileRequest({before,token:'a'.repeat(32)}))).status,401);assert.equal(calls.length,0);authorized=true;
 const result=await mobile.DELETE(mobileRequest({before,token:'a'.repeat(32),source:'group1',device:'another-device',scope:'finder_all'}));assert.equal(result.status,200);
 assert.deepEqual(calls.at(-1),{before,token:'a'.repeat(32),source:'group1',device,scope:'facebook',apply:true});
});
test('mobile rejects invalid source, absent preview and oversized streamed body before cleanup',async()=>{
 calls=[];assert.equal((await mobile.DELETE(mobileRequest({before,token:'a'.repeat(32),source:'../all'}))).status,409);
 assert.equal((await mobile.DELETE(mobileRequest({before}))).status,400);
 assert.equal((await mobile.DELETE(mobileRequest({before,token:'a'.repeat(32),padding:'x'.repeat(5000)}))).status,409);assert.equal(calls.length,0);
 const response=await mobile.GET(new Request('https://manager.test?changes=1&after=0',{headers:{authorization:'Bearer paired'}}));assert.equal(response.status,200);assert.deepEqual((await response.json()).events,[]);
});
test('Manager deletion requires operator, same-origin intent and preview token',async()=>{
 const req=(origin:string)=>new Request('https://flip-manager-ai.vercel.app/api/history/cleanup',{method:'DELETE',headers:{origin,'sec-fetch-site':'same-origin','x-facebook-watcher-action':'clear-watcher-history','content-type':'application/json'},body:JSON.stringify({before,token:'a'.repeat(32)})});
 calls=[];operator=false;assert.equal((await manager.DELETE(req('https://flip-manager-ai.vercel.app'))).status,401);operator=true;
 assert.equal((await manager.DELETE(req('https://attacker.test'))).status,403);assert.equal(calls.length,0);
 assert.equal((await manager.DELETE(req('https://flip-manager-ai.vercel.app'))).status,200);assert.equal(calls.at(-1)?.scope,'history');
 fail='CLEANUP_PREVIEW_CHANGED';assert.equal((await manager.DELETE(req('https://flip-manager-ai.vercel.app'))).status,409);fail='password=must-not-leak';const response=await manager.DELETE(req('https://flip-manager-ai.vercel.app'));assert.equal(response.status,503);assert(!(await response.text()).includes('must-not-leak'));fail='';
});

test('automatic retention cannot be invoked without its configured secret',async()=>{
 const previous=process.env.CRON_SECRET;process.env.CRON_SECRET='cron-fixture-only';
 try{
  assert.equal((await cron.GET(new Request('https://manager.test/api/jobs/history-retention'))).status,401);
  assert.equal((await cron.GET(new Request('https://manager.test/api/jobs/history-retention',{headers:{authorization:'Bearer wrong'}}))).status,401);
  assert.equal((await cron.GET(new Request('https://manager.test/api/jobs/history-retention',{headers:{authorization:'Bearer cron-fixture-only'}}))).status,200);
 }finally{if(previous===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=previous;}
});
