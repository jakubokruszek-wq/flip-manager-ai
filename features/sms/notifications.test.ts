import assert from 'node:assert/strict';
import test,{mock} from 'node:test';
mock.module('@/features/push/server',{namedExports:{sendDevicePush:async()=>undefined}});
mock.module('@/lib/supabase/admin',{namedExports:{createAdminClient:()=>{throw new Error('injected only');}}});
const {deliverSmsReplyPush,smsReplyPayload}=await import('./notifications.ts');
function fixture(role='operator',fail=false){
 const calls:Record<string,unknown>[]=[];const sends:unknown[]=[];
 const deps={database:()=>({auth:{admin:{getUserById:async()=>({data:{user:{app_metadata:{role}}},error:null})}},rpc:async(name:string,args?:Record<string,unknown>)=>{calls.push({name,...args});return name==='manager_sms_claim_push'?{data:[{event_id:'event',token:'lease',owner_id:'owner',thread_id:'thread',message_id:'message',endpoint:'https://push.services.mozilla.com/x',p256dh:'key',auth:'key'}],error:null}:{data:true,error:null};}}),send:async(sub:unknown,payload:unknown)=>{sends.push({sub,payload});if(fail)throw {statusCode:410};}};
 return {calls,sends,deps:deps as unknown as Parameters<typeof deliverSmsReplyPush>[0]};
}
test('reply push is private, links to the exact thread, and finishes only its leased event',async()=>{
 const f=fixture();assert.equal((await deliverSmsReplyPush(f.deps)).sent,1);assert.equal(f.sends.length,1);
 assert.equal(f.calls[1].p_token,'lease');assert.equal(f.calls[1].p_success,true);
 const payload=smsReplyPayload('thread','message');assert.equal(payload.data.url,'/sms?thread=thread');assert.doesNotMatch(JSON.stringify(payload),/phone|fixture/);
});
test('expired device is disabled; revoked operator receives nothing; preview never sends',async()=>{
 const f=fixture('operator',true);assert.equal((await deliverSmsReplyPush(f.deps)).sent,0);assert.equal(f.calls[1].p_expired,true);
 const viewer=fixture('viewer');await deliverSmsReplyPush(viewer.deps);assert.equal(viewer.sends.length,0);
 const old=process.env.VERCEL_ENV;process.env.VERCEL_ENV='preview';try{const p=fixture();await deliverSmsReplyPush(p.deps);assert.equal(p.calls.length,0);}finally{if(old===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=old;}
});
