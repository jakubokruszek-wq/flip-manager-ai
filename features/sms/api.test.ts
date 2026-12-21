import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test,{mock} from "node:test";
const owner="11111111-1111-4111-8111-111111111111",conn="22222222-2222-4222-8222-222222222222",thread="33333333-3333-4333-8333-333333333333",command="44444444-4444-4444-8444-444444444444";
const creds={login:"fixture",password:"fixture",signingKey:"fixture-signing-key"};
let dbCalls=0,sendCalls=0,receiveCalls=0,claimed=false,failSend=false,resumePrepared=false,status="prepared";
let pendingFixture:Record<string,unknown>[]|null=null;
let threadDeletePending=false;
const records:Record<string,unknown>[]=[];
class Query implements PromiseLike<{data:unknown;error:null}> {
 table:string;op="select";filters:Record<string,unknown>={};updateData:Record<string,unknown>={};singular=false;
 constructor(table:string){this.table=table;}
 select(){return this;}
 eq(key:string,value:unknown){this.filters[key]=value;return this;}
 is(){return this;}
 or(){return this;}
 in(key:string,value:unknown){this.filters[key]=value;return this;}
 update(data:Record<string,unknown>){this.op="update";this.updateData=data;return this;}
 order(){return this;}limit(){return this;}
 maybeSingle(){this.singular=true;return this;}single(){this.singular=true;return this;}
 then<TResult1={data:unknown;error:null},TResult2=never>(resolve?:((v:{data:unknown;error:null})=>TResult1|PromiseLike<TResult1>)|null,reject?:((reason:unknown)=>TResult2|PromiseLike<TResult2>)|null):PromiseLike<TResult1|TResult2>{
  records.push({table:this.table,op:this.op,filters:this.filters,...this.updateData});
  let data:unknown=null;
  if(this.table==="manager_sms_connections")data={id:conn,owner_id:owner,device_id:"phone-one",device_name:"Android",sim_number:1,enabled:true};
  if(this.table==="manager_sms_threads")data={id:thread,phone:"+48600123456"};
  if(this.table==="manager_sms_messages" && this.op==="select" && pendingFixture)data=pendingFixture;
  if(this.table==="manager_sms_messages" && this.op==="select" && resumePrepared)data=[{id:command,status:"prepared"}];
  if(this.table==="manager_sms_messages" && this.op==="update") {
    if(this.updateData.body==="[Usunięto]")data=[{id:command}];
    if(this.filters.status==="prepared") {if(!claimed){claimed=true;status="submitting";data={id:command,body:"Hello",thread_id:thread,created_at:new Date().toISOString()};}}
    else if(this.updateData.status&&this.filters.status===status){status=String(this.updateData.status);}
  }
  return Promise.resolve({data,error:null}).then(resolve,reject);
 }
}
mock.module("@/lib/supabase/admin",{namedExports:{createAdminClient:()=>{dbCalls++;return {auth:{admin:{getUserById:async()=>({data:{user:{app_metadata:{role:"operator"}}},error:null})}},from:(table:string)=>new Query(table),rpc:async(name:string,args:Record<string,unknown>)=>{
 if(name==="manager_sms_update_signing_key"){records.push({rpc:name,...args});assert.equal(args.p_owner,owner);assert.equal(args.p_connection,conn);return {data:null,error:null};}
 if(name==="manager_sms_delete_thread"){records.push({rpc:name,...args});return threadDeletePending?{data:null,error:{message:"SMS_THREAD_PENDING"}}:{data:true,error:null};}
 if(name==="manager_sms_mark_read"||name==="manager_sms_save_push"){records.push({rpc:name,...args});return {data:true,error:null};}
 if(name==="manager_sms_start_thread"||name==="manager_sms_assign_reply"){records.push({rpc:name,...args});return {data:name==="manager_sms_start_thread"?thread:true,error:null};}
 if(name==="manager_sms_credentials")return {data:creds,error:null};
 if(name==="manager_sms_prepare")return {data:{id:command,status},error:null};
 if(name==="manager_sms_receive"){receiveCalls++;assert.equal(args.p_owner,owner);assert.equal(args.p_connection,conn);return {data:false,error:null};}
 throw new Error("Unexpected RPC");
}};}}});
const {smsApi,smsWebhook}=await import("./api.ts");
const {OperatorAuthorizationError}=await import("@/features/auth/operator");
const auth=async()=>({id:owner,email:null});
function request(body:Record<string,unknown>){return new Request("https://flip-manager-ai.vercel.app/api/sms",{method:"POST",headers:{"Content-Type":"application/json",origin:"https://flip-manager-ai.vercel.app"},body:JSON.stringify(body)});}

test("unauthorized callers cannot construct privileged database client; cross-origin operator mutation rejected",async()=>{
 const before=dbCalls;
 const r=await smsApi(request({action:"send"}),async()=>{throw new OperatorAuthorizationError(401,"OPERATOR_SESSION_REQUIRED");});
 assert.equal(r.status,401);assert.equal(dbCalls,before);
 const forged=new Request("https://flip-manager-ai.vercel.app/api/sms",{method:"POST",headers:{origin:"https://attacker.test","Content-Type":"application/json"},body:"{}"});
 assert.equal((await smsApi(forged,auth)).status,403);assert.equal(dbCalls,before);
});
test("double submit performs one provider send; accepted and timeout statuses are accurately persisted",async(t)=>{
 t.mock.method(globalThis,"fetch",async(url:string|URL|Request,init?:RequestInit)=>{
  assert.equal(url,"https://api.sms-gate.app/3rdparty/v1/messages");sendCalls++;
  const body=JSON.parse(String(init?.body));assert.equal(body.id,command);assert.deepEqual(body.phoneNumbers,["+48600123456"]);assert.equal(body.deviceId,"phone-one");assert.equal(body.simNumber,1);
  if(failSend)throw new Error("Network timeout after provider accepted");
  return Response.json({id:command,state:"Pending",recipients:[]});
 });
 const body={action:"send",threadId:thread,commandId:command,text:"Hello"};
 assert.equal((await smsApi(request(body),auth)).status,200);assert.equal(status,"queued");
 await smsApi(request(body),auth);assert.equal(sendCalls,1);
 claimed=false;status="prepared";failSend=true;
 const timeout=await smsApi(request(body),auth);assert.equal((await timeout.json()).uncertain,true);assert.equal(status,"unknown");
 await smsApi(request(body),auth);assert.equal(sendCalls,2,"timeout is never automatically resent");
 claimed=false;status="prepared";failSend=false;resumePrepared=true;
 const resumed=await smsApi(request({action:"reconcile"}),auth);assert.equal(resumed.status,200);assert.equal(status,"queued");assert.equal(sendCalls,3,"a saved but unsubmitted command is safely claimed and submitted once");resumePrepared=false;
 assert.ok(records.filter(r=>r.table==="manager_sms_messages").every(r=>(r.filters as Record<string,unknown>).owner_id===owner));
});
test("incoming requests require valid signature, matching device/SIM and known-sender persistence gate",async()=>{
 const payload={id:"event-fixture",webhookId:`${conn.slice(0,34)}r`,event:"sms:received",deviceId:"phone-one",payload:{messageId:"phone-msg",sender:"+48600123456",simNumber:1,message:"reply",receivedAt:new Date().toISOString()}};
 const make=(event=payload,valid=true)=>{
  const raw=JSON.stringify(event);const timestamp=Math.floor(Date.now()/1000).toString();
  return new Request(`https://flip-manager-ai.vercel.app/api/sms/webhook?connection=${conn}`,{method:"POST",headers:{"x-timestamp":timestamp,"x-signature":valid?createHmac("sha256",creds.signingKey).update(raw+timestamp).digest("hex"):"00"},body:raw});
 };
 assert.equal((await smsWebhook(make(payload,false))).status,401);assert.equal(receiveCalls,0);
 assert.equal((await smsWebhook(make({...payload,deviceId:"wrong-phone"}))).status,403);assert.equal(receiveCalls,0);
 assert.equal((await smsWebhook(make({...payload,payload:{...payload.payload,simNumber:2}}))).status,200);assert.equal(receiveCalls,0);
 assert.equal((await smsWebhook(make())).status,200);assert.equal(receiveCalls,1);
});

test("passive refresh reconciles permission failures without sending, hides raw device errors and cannot submit prepared commands",async(t)=>{
 const before=sendCalls;status="queued";pendingFixture=[{id:command,status:"queued"}];
 t.mock.method(globalThis,"fetch",async(url:string|URL|Request,init?:RequestInit)=>{
  assert.equal(init?.method,"GET");assert.equal(url,`https://api.sms-gate.app/3rdparty/v1/messages/${command}`);
  return Response.json({id:command,state:"Failed",recipients:[{state:"Failed",error:"uid 999 does not have android.permission.SEND_SMS. private-context"}]});
 });
 const r=await smsApi(request({action:"refresh"}),auth);assert.equal(r.status,200);assert.equal(status,"failed");
 assert.ok(records.some(x=>x.failure_code==="SMS_PERMISSION"&&typeof x.status_checked_at==="string"));
 assert.doesNotMatch(JSON.stringify(records),/private-context/);
 assert.equal(sendCalls,before);
 pendingFixture=[{id:command,status:"prepared"}];claimed=false;
 await smsApi(request({action:"refresh"}),auth);assert.equal(claimed,false);
 pendingFixture=null;
});

test("operator can repair only their selected connection key without sending or returning credentials",async(t)=>{
 t.mock.method(globalThis,"fetch",async()=>{throw new Error("key repair must not send SMS or read inbox");});
 const result=await smsApi(request({action:"updateSigningKey",signingKey:"new-fixture-signing-key",ownerId:"attacker"}),auth);
 assert.equal(result.status,200);assert.deepEqual(await result.json(),{ok:true});
 assert.ok(records.some(x=>x.rpc==="manager_sms_update_signing_key"&&x.p_owner===owner&&x.p_signing_key==="new-fixture-signing-key"));
 assert.equal((await smsApi(request({action:"updateSigningKey",signingKey:"short"}),auth)).status,400);
});

test("deleting message text is owner/thread scoped, permits only terminal states and performs no phone action",async(t)=>{
 t.mock.method(globalThis,"fetch",async()=>{throw new Error("history deletion must not contact the phone or cancel an SMS");});
 const r=await smsApi(request({action:"deleteMessage",threadId:thread,messageId:command,ownerId:"attacker"}),auth);assert.equal(r.status,200);assert.equal((await r.json()).removed,1);
 const write=[...records].reverse().find(x=>x.body==="[Usunięto]");assert.ok(write);
 const filters=write.filters as Record<string,unknown>;assert.equal(filters.owner_id,owner);assert.equal(filters.thread_id,thread);assert.equal(filters.id,command);
 assert.deepEqual(filters.status,["failed","sent","delivered","received"]);
 const clear=await smsApi(request({action:"clearFailed",threadId:thread}),auth);assert.equal(clear.status,200);
 const clearWrite=[...records].reverse().find(x=>x.body==="[Usunięto]");assert.equal((clearWrite?.filters as Record<string,unknown>).status,"failed");
});

test("deleting a number uses an owner-scoped atomic RPC and preserves unresolved sends",async(t)=>{
 t.mock.method(globalThis,"fetch",async()=>{throw new Error("number deletion must not contact the phone");});
 const r=await smsApi(request({action:"deleteThread",threadId:thread,ownerId:"attacker"}),auth);assert.equal(r.status,200);
 assert.ok(records.some(x=>x.rpc==="manager_sms_delete_thread"&&x.p_owner===owner&&x.p_thread===thread));
 threadDeletePending=true;
 const blocked=await smsApi(request({action:"deleteThread",threadId:thread}),auth);assert.equal(blocked.status,409);threadDeletePending=false;
});

test("new apartments retain their explicit subject and normalized recipient; reply assignment is owner scoped",async()=>{
 for(const [title,phone]of [["Miarki","600123456"],["Bracka","600222333"]]){
  const r=await smsApi(request({action:"start",title,phone,confirmed:true}),auth);assert.equal(r.status,200);
  assert.ok(records.some(x=>x.rpc==="manager_sms_start_thread"&&x.p_title===title&&x.p_phone===`+48${phone}`&&x.p_owner===owner));
 }
 assert.equal((await smsApi(request({action:"start",phone:"600123456",confirmed:true}),auth)).status,400);
 const a=await smsApi(request({action:"assignReply",messageId:command,threadId:thread,ownerId:"attacker"}),auth);assert.equal(a.status,200);
 assert.ok(records.some(x=>x.rpc==="manager_sms_assign_reply"&&x.p_owner===owner&&x.p_message===command&&x.p_target===thread));
});


test("status and unread mutations remain owner scoped; drafts cannot send an SMS",async(t)=>{
 const before=sendCalls;
 const oldKey=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 t.mock.method(globalThis,"fetch",async()=>{throw new Error("must not send or contact a model without key");});
 try {
  const stage=await smsApi(request({action:"setStage",threadId:thread,stage:"viewing",ownerId:"attacker"}),auth);assert.equal(stage.status,200);
  assert.ok(records.some(x=>x.table==="manager_sms_threads"&&x.stage==="viewing"&&(x.filters as Record<string,unknown>).owner_id===owner));
  assert.equal((await smsApi(request({action:"setStage",threadId:thread,stage:"__proto__"}),auth)).status,400);
  const read=await smsApi(request({action:"markRead",threadId:thread,messageIds:[command],ownerId:"attacker"}),auth);assert.equal(read.status,200);
  assert.ok(records.some(x=>x.rpc==="manager_sms_mark_read"&&x.p_owner===owner));
  assert.equal((await smsApi(request({action:"suggestReply",threadId:thread,goal:"price"}),auth)).status,400);
  const draft=await smsApi(request({action:"suggestReply",threadId:thread,goal:"documents"}),auth);assert.equal(draft.status,200);assert.equal((await draft.json()).source,"template");
  assert.equal(sendCalls,before);
 }finally{if(oldKey!==undefined)process.env.OPENAI_API_KEY=oldKey;}
});
