import assert from "node:assert/strict";
import test,{mock} from "node:test";
mock.module("server-only",{defaultExport:{}});
let role="operator",found=true,sends=0,broken=false;
const filters:Record<string,unknown>[]=[];
mock.module("@/lib/supabase/admin",{namedExports:{createAdminClient:()=>({auth:{admin:{getUserById:async()=>({data:{user:{app_metadata:{role}}},error:null})}},from:()=>{const f:Record<string,unknown>={};filters.push(f);const chain={select(){return chain;},eq(key:string,value:unknown){f[key]=value;return chain;},maybeSingle:async()=>({data:found?{endpoint:"private-endpoint",p256dh:"private-key",auth:"private-auth"}:null,error:null})};return chain;}})}});
mock.module("./device-health.ts",{namedExports:{pushConfigurationHealth:()=>({ready:true,code:"READY"}),pushFailure:()=>({code:"CREDENTIALS_REJECTED",status:403})}});
mock.module("./server.ts",{namedExports:{sendDevicePush:async()=>{sends++;if(broken)throw {statusCode:403};}}});
const {diagnoseFinderPush}=await import("./finder-diagnostics.ts");
const ownerId="11111111-1111-4111-8111-111111111111",subscriptionId="22222222-2222-4222-8222-222222222222";
const post=()=>new Request("https://manager.invalid/api/jobs/finder-top-push?diagnostics=1",{method:"POST",body:JSON.stringify({ownerId,subscriptionId})});
test("operational probe sends only an exact owned opted-in device with current trusted role",async()=>{
 assert.equal((await diagnoseFinderPush(new Request("https://manager.invalid"))).status,200);assert.equal(sends,0);assert.equal(filters.length,0);
 const response=await diagnoseFinderPush(post());assert.deepEqual(await response.json(),{ready:true,accepted:true});assert.equal(sends,1);
 assert.deepEqual(filters.at(-1),{id:subscriptionId,user_id:ownerId,enabled:true});
 role="viewer";assert.equal((await diagnoseFinderPush(post())).status,404);assert.equal(sends,1);
 role="operator";found=false;assert.equal((await diagnoseFinderPush(post())).status,404);assert.equal(sends,1);
 found=true;broken=true;const denied=await diagnoseFinderPush(post());assert.deepEqual(await denied.json(),{ready:true,accepted:false,code:"CREDENTIALS_REJECTED",status:403});
});
