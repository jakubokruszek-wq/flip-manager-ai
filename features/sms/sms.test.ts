import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { normalizePhone, phoneCandidates, proposal } from "./model.ts";
import { verifyWebhook, gateway, deliveryStatus, failureCode, GatewayError } from "./gateway.ts";

test("phone confirmation helpers accept international and Polish numbers, reject incomplete inputs",()=>{
  assert.equal(normalizePhone("600 123-456"),"+48600123456");
  assert.equal(normalizePhone("0048 600123456"),"+48600123456");
  assert.equal(normalizePhone("+44 7700 900123"),"+447700900123");
  assert.throws(()=>normalizePhone("123"));
  assert.deepEqual(phoneCandidates("tel. 600 123 456, lub +48 600 123 456. cena 215000 zł"),["+48600123456"]);
  assert.match(proposal("Łódź, Polesie",215000),/215\s000/);
  assert.doesNotMatch(proposal("Mieszkanie"),/undefined|NaN/);
});
test("official Android webhook signature format accepts authentic event and rejects changes, stale and malformed events",()=>{
  const raw='{"event":"sms:received","id":"fixture"}';const ts="1800000000";const key="test-signing-key-not-a-secret";
  const signature=createHmac("sha256",key).update(raw+ts).digest("hex");
  assert.equal(verifyWebhook(raw,ts,signature,key,1800000000000),true);
  assert.equal(verifyWebhook(raw+" ",ts,signature,key,1800000000000),false);
  assert.equal(verifyWebhook(raw,ts,signature,key,1800000400000),false);
  assert.equal(verifyWebhook(raw,ts,"00",key,1800000000000),false);
});
test("gateway sends to fixed HTTPS URL, forbids redirects, preserves command and uses explicit device and SIM",async(t)=>{
  t.mock.method(globalThis,"fetch",async(url:string|URL|Request,init?:RequestInit)=>{
    assert.equal(url,"https://api.sms-gate.app/3rdparty/v1/messages");
    assert.equal(init?.redirect,"error");
    const body=JSON.parse(String(init?.body));assert.equal(body.id,"command-one");assert.equal(body.deviceId,"one-phone");assert.equal(body.simNumber,2);
    assert.equal(new Headers(init?.headers).get("authorization"),"Basic Zml4dHVyZTpwYXNz");
    return Response.json({id:body.id,state:"Pending",recipients:[]});
  });
  const r=await gateway({login:"fixture",password:"pass",signingKey:"test"},"/messages","POST",{id:"command-one",deviceId:"one-phone",simNumber:2});
  assert.equal((r as {id:string}).id,"command-one");
});
test("delivery status does not call an accepted request delivered; provider error body never leaks",async(t)=>{
  assert.equal(deliveryStatus({id:"x",state:"Pending"}),"queued");
  assert.equal(deliveryStatus({id:"x",state:"Processed",recipients:[{state:"Sent"}]}),"sent");
  assert.equal(deliveryStatus({id:"x",state:"Processed",recipients:[{state:"Delivered"}]}),"delivered");
  t.mock.method(globalThis,"fetch",async()=>new Response("private provider error",{status:401}));
  await assert.rejects(gateway({login:"x",password:"x",signingKey:"x"},"/devices"),e=>e instanceof GatewayError && e.status===401 && !e.message.includes("private"));
});

test("database isolates owners, deduplicates sends/replies, excludes unknown SMS and atomically enforces limits",async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
      create schema auth;create table auth.users(id uuid primary key);create table public.listings(id uuid primary key);
      create schema vault;create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text,name text,description text);
      create view vault.decrypted_secrets as select id,secret as decrypted_secret from vault.secrets;
      create function vault.create_secret(text,text,text) returns uuid language sql as 'insert into vault.secrets(secret,name,description) values($1,$2,$3) returning id';
      create function vault.update_secret(uuid,text) returns void language sql as 'update vault.secrets set secret=$2 where id=$1';
      grant usage on schema vault,auth to service_role;grant all on all tables in schema vault to service_role;grant execute on all functions in schema vault to service_role;`);
    await db.exec(readFileSync(new URL("../../supabase/migrations/20261221072849_manager_phone_sms.sql",import.meta.url),"utf8"));
    await db.exec(readFileSync(new URL("../../supabase/migrations/20261221082635_manager_sms_diagnostics.sql",import.meta.url),"utf8"));
    await db.exec(readFileSync(new URL("../../supabase/migrations/20261221115115_manager_sms_webhook_repair.sql",import.meta.url),"utf8"));
    await db.exec(readFileSync(new URL("../../supabase/migrations/20261221115651_manager_sms_history_cleanup.sql",import.meta.url),"utf8"));
    const owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222",conn="33333333-3333-4333-8333-333333333333",thread="44444444-4444-4444-8444-444444444444",msg="55555555-5555-4555-8555-555555555555";
    await db.query("insert into auth.users values($1),($2)",[owner,other]);
    await db.exec("set role service_role");
    await db.query("select public.manager_sms_connect($1,$2,$3,'phone-one','Phone',1)",[owner,conn,JSON.stringify({login:"fixture",password:"fixture"})]);
    assert.equal((await db.query<{c:unknown}>("select manager_sms_credentials($1,$2) as c",[other,conn])).rows[0].c,null);
    await db.query("update manager_sms_connections set enabled=true where owner_id=$1",[owner]);
    await assert.rejects(db.query("select manager_sms_update_signing_key($1,$2,'new-signing-key')",[other,conn]),/SMS_CONNECTION_NOT_FOUND/);
    await db.query("select manager_sms_update_signing_key($1,$2,'new-signing-key')",[owner,conn]);
    const repaired=(await db.query<{c:{login:string;password:string;signingKey:string}}>("select manager_sms_credentials($1,$2) as c",[owner,conn])).rows[0].c;
    assert.equal(repaired.login,"fixture");assert.equal(repaired.password,"fixture");assert.equal(repaired.signingKey,"new-signing-key");
    await db.query("insert into manager_sms_threads(id,owner_id,title,phone) values($1,$2,'test','+48600123456')",[thread,owner]);
    await assert.rejects(db.query("select manager_sms_prepare($1,$2,$3,'hello')",[other,thread,msg]));
    await db.query("select manager_sms_prepare($1,$2,$3,'hello')",[owner,thread,msg]);
    await db.query("select manager_sms_prepare($1,$2,$3,'hello')",[owner,thread,msg]);
    assert.equal((await db.query<{c:number}>("select count(*)::int as c from manager_sms_messages")).rows[0].c,1);
    await assert.rejects(db.query("select manager_sms_prepare($1,$2,$3,'different')",[owner,thread,msg]),/SMS_COMMAND_CONFLICT/);
    const claim=()=>db.query("update manager_sms_messages set status='submitting' where id=$1 and owner_id=$2 and status='prepared' returning id",[msg,owner]);
    assert.equal((await claim()).rows.length,1);assert.equal((await claim()).rows.length,0);
    await db.query("update manager_sms_messages set status='unknown' where id=$1",[msg]);
    await assert.rejects(db.query("select manager_sms_prepare($1,$2,gen_random_uuid(),'again')",[owner,thread]),/SMS_WAIT_FOR_STATUS/);
    assert.equal((await db.query<{saved:boolean}>("select manager_sms_receive($1,$2,'evt-unknown','+48600999999','private',now()) as saved",[owner,conn])).rows[0].saved,false);
    await db.query("select manager_sms_receive($1,$2,'evt-known','+48600123456','reply',now())",[owner,conn]);
    await db.query("select manager_sms_receive($1,$2,'evt-known','+48600123456','reply',now())",[owner,conn]);
    assert.equal((await db.query<{c:number}>("select count(*)::int as c from manager_sms_messages where direction='in'")).rows[0].c,1);
    await db.query("update manager_sms_messages set status='sent',created_at=now()-interval '31 seconds' where direction='out'");
    for(let i=0;i<19;i++)await db.query("insert into manager_sms_messages(id,owner_id,thread_id,direction,body,status,created_at) values(gen_random_uuid(),$1,$2,'out','fixture','sent',now()-interval '31 seconds')",[owner,thread]);
    await assert.rejects(db.query("select manager_sms_prepare($1,$2,gen_random_uuid(),'over limit')",[owner,thread]),/SMS_DAILY_LIMIT/);
    const unauthorizedHide=await db.query("update manager_sms_messages set body='[Usunięto]',hidden_at=now() where owner_id=$1 and id=$2 and status in ('sent','delivered','failed','received') returning id",[other,msg]);assert.equal(unauthorizedHide.rows.length,0);
    await db.query("update manager_sms_messages set body='[Usunięto]',hidden_at=now() where owner_id=$1 and id=$2 and status in ('sent','delivered','failed','received')",[owner,msg]);
    await assert.rejects(db.query("select manager_sms_prepare($1,$2,$3,'hello')",[owner,thread,msg]),/SMS_COMMAND_CONFLICT/);
    await db.query("update manager_sms_messages set body='[Usunięto]',hidden_at=now() where owner_id=$1 and event_id='evt-known'",[owner]);
    await db.query("select manager_sms_receive($1,$2,'evt-known','+48600123456','reply',now())",[owner,conn]);
    assert.equal((await db.query<{body:string}>("select body from manager_sms_messages where owner_id=$1 and event_id='evt-known'",[owner])).rows[0].body,"[Usunięto]","delayed webhook cannot restore deleted text");
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select * from manager_sms_messages"),/permission denied/);
    await assert.rejects(db.query<{c:unknown}>("select manager_sms_credentials($1,$2)",[owner,conn]),/permission denied/);
    await db.exec("set role service_role");await db.query("select manager_sms_disconnect($1)",[owner]);
    assert.equal((await db.query<{c:number}>("select count(*)::int as c from vault.secrets")).rows[0].c,0);
    assert.equal((await db.query<{c:number}>("select count(*)::int as c from manager_sms_messages")).rows[0].c,21);
  }finally{await db.close();}
});

test("safe diagnostic codes distinguish old expiry from Android permission and SIM/network failures",()=>{
 const failed=(error:string)=>({id:"fixture",state:"Failed",recipients:[{state:"Failed",error}]});
 assert.equal(failureCode(failed("TTL expired")),"EXPIRED");
 assert.equal(failureCode(failed("uid 10144 does not have android.permission.SEND_SMS.")),"SMS_PERMISSION");
 assert.equal(failureCode(failed("invalid subscription")),"SIM_UNAVAILABLE");
 assert.equal(failureCode(failed("radio off")),"NO_SERVICE");
 assert.equal(failureCode(failed("private unexpected provider contents")),"DEVICE_FAILURE");
 assert.equal(failureCode({id:"x",state:"Pending"}),null);
});
