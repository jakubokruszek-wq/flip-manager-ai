import assert from "node:assert/strict";
import test,{mock} from "node:test";
mock.module("server-only",{defaultExport:{}});
const sends:unknown[]=[]; const conditions:Record<string,unknown>[]=[];
const endpoint="https://fcm.googleapis.com/current-device";
let db:unknown;
mock.module("@/lib/supabase/admin",{namedExports:{createAdminClient:()=>db}});
mock.module("./server.ts",{namedExports:{sendDevicePush:async(...args:unknown[])=>{sends.push(args);}}});
const { parseFinderSubscription, testFinderPush, disableFinderPush }=await import("./finder-store.ts");
test("subscription accepts known HTTPS push hosts and bounded key lengths only",()=>{
 const good={endpoint,keys:{p256dh:Buffer.alloc(65,1).toString("base64url"),auth:Buffer.alloc(16,2).toString("base64url")}};
 assert.deepEqual(parseFinderSubscription(good),good);
 for(const value of ["http://fcm.googleapis.com/x","https://127.0.0.1/x","https://fcm.googleapis.com.attacker.test/x","https://user@fcm.googleapis.com/x","https://fcm.googleapis.com:444/x","https://fcm.googleapis.com/x#fragment"]) assert.throws(()=>parseFinderSubscription({...good,endpoint:value}));
 assert.throws(()=>parseFinderSubscription({...good,keys:{...good.keys,auth:"short"}}));
});
test("real store query scopes manual test and disable to the authenticated owner and exact device",async()=>{
 db={from:()=>{const where:Record<string,unknown>={};conditions.push(where);const chain={select(){return chain;},update(){return chain;},eq(key:string,value:unknown){where[key]=value;return chain;},maybeSingle:async()=>({data:where.user_id==="owner"&&where.endpoint===endpoint?{id:"subscription",endpoint,p256dh:"owned-key",auth:"owned-auth"}:null,error:null})};return chain;}};
 await testFinderPush("owner",endpoint);
 assert.equal(sends.length,1);assert.deepEqual(conditions.at(-1),{user_id:"owner",endpoint,enabled:true});
 await assert.rejects(testFinderPush("other",endpoint),/Najpierw włącz TOP/);
 await assert.rejects(testFinderPush("owner","https://fcm.googleapis.com/different"),/Najpierw włącz TOP/);
 assert.equal(sends.length,1,"unauthorized targets never reach transport");
 await disableFinderPush("owner",endpoint);assert.deepEqual(conditions.at(-1),{user_id:"owner",endpoint});
 await assert.rejects(disableFinderPush("other",endpoint),/Brak subskrypcji/);
});
