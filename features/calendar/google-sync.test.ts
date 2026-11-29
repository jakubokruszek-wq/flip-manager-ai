import assert from 'node:assert/strict';
import fs from 'node:fs';
import test,{mock} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import type {GoogleCalendarEvent} from './google-client.ts';
const db=new PGlite();
const owner='11111111-1111-4111-8111-111111111111';
// Small PostgREST adapter: the synchronizer still runs against real Postgres
// constraints, generated pending flags and the production version trigger.
function from(table:string){
 assert(['manager_calendar_events','manager_calendar_connections'].includes(table));
 let mode='select';let patch:Record<string,unknown>={};const values:unknown[]=[];const where:string[]=[];let cap='';let ordered='';
 const ident=(s:string)=>{assert.match(s,/^[a-z_]+$/);return '"'+s+'"';};
 const param=(v:unknown)=>{values.push(v);return '$'+values.length;};
 const query={
  select:()=>query,
  eq:(k:string,v:unknown)=>{where.push(ident(k)+'='+param(v));return query;},
  is:(k:string,v:unknown)=>{assert.equal(v,null);where.push(ident(k)+' is null');return query;},
  or:()=>{where.push('(synclease_until is null or synclease_until<now())');return query;},
  order:(k:string)=>{ordered=' order by '+ident(k);return query;},
  limit:(n:number)=>{cap=' limit '+Number(n);return query;},
  update:(p:Record<string,unknown>)=>{mode='update';patch=p;return query;},
  insert:(p:Record<string,unknown>)=>{mode='insert';patch=p;return query;},
  maybeSingle:async()=>{const r=await run();return{...r,data:Array.isArray(r.data)?r.data[0]??null:r.data};},
  then:(resolve:(value:unknown)=>unknown,reject:(reason:unknown)=>unknown)=>run().then(resolve,reject),
 };
 async function run(){
  const suffix=where.length?' where '+where.join(' and '):'';
  const assignments=Object.entries(patch).map(([key,value])=>[ident(key),param(key==='google_conflict'&&value?JSON.stringify(value):value)]);
  const sql=mode==='select'?`select * from ${table}${suffix}${ordered}${cap}`:mode==='insert'?`insert into ${table} (${assignments.map(a=>a[0])}) values (${assignments.map(a=>a[1])}) returning *`:`update ${table} set ${assignments.map(a=>a.join('='))}${suffix} returning *`;
  try{return{data:(await db.query(sql,values)).rows,error:null};}catch(error){return{data:null,error:{code:(error as {code:string}).code}};}
 }
 return query;
}
mock.module('@/lib/supabase/admin',{namedExports:{createAdminClient:()=>({from})}});
mock.module('@/features/calendar/google-auth',{namedExports:{calendarConfigured:()=>true,getCalendarToken:async()=> 'offline-fixture'}});
const {syncCalendarForOperator}=await import('./google-sync.ts');
test('Google-created meeting imports once, edits in both directions and cancels; failed imports do not advance cursor',async()=>{
 await db.exec(`create schema auth;create table auth.users(id uuid primary key);create table properties(id uuid primary key);create role anon;create role authenticated;create role service_role bypassrls;create function auth.uid() returns uuid language sql as $$select null::uuid$$;create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;`);
 await db.exec(fs.readFileSync('supabase/migrations/20261128192404_manager_private_calendar.sql','utf8'));
 await db.query('insert into auth.users values($1)',[owner]);
 await db.query("insert into manager_calendar_connections(owner_id,calendar_id,connected_at) values($1,'own-calendar',now())",[owner]);
 let remote:GoogleCalendarEvent={id:'created-on-phone',etag:'v1',summary:'Wizyta',start:{dateTime:'2026-12-15T16:00:00Z'},end:{dateTime:'2026-12-15T17:00:00Z'}};
 let writes=0;const original=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{
  const url=new URL(String(input));assert.equal(url.origin,'https://www.googleapis.com');assert(url.pathname.startsWith('/calendar/v3/calendars/own-calendar/events'));
  if(init?.method==='PATCH'){assert.equal(new Headers(init.headers).get('if-match'),remote.etag);remote={...remote,...JSON.parse(String(init.body)),etag:'v'+(++writes+1)};return Response.json(remote);}
  if(url.pathname.endsWith('/'+remote.id))return Response.json(remote);
  assert(!init?.method||init.method==='GET','import must not create another Google event');return Response.json({items:[remote],nextSyncToken:'delta'});
 };
 const local=async()=> (await db.query<Record<string,unknown>>('select * from manager_calendar_events')).rows;
 try{
  assert.equal((await syncCalendarForOperator(owner)).pulled,1);let rows=await local();assert.equal(rows.length,1);const id=rows[0].id;assert.equal(rows[0].sync_pending,false);
  await syncCalendarForOperator(owner);assert.equal((await local()).length,1);assert.equal(writes,0);
  await db.query("update manager_calendar_events set title='Notariusz' where id=$1",[id]);assert.equal((await syncCalendarForOperator(owner)).pushed,1);assert.equal(remote.summary,'Notariusz');assert.equal((await local())[0].sync_pending,false);
  remote={...remote,etag:'phone-edit',start:{dateTime:'2026-12-17T16:00:00Z'},end:{dateTime:'2026-12-17T17:00:00Z'}};
  assert.equal((await syncCalendarForOperator(owner)).pulled,1);rows=await local();assert.equal(new Date(String(rows[0].starts_at)).toISOString(),'2026-12-17T16:00:00.000Z');assert.equal(rows[0].sync_pending,false);
  remote={id:remote.id,etag:'phone-cancel',status:'cancelled'};await syncCalendarForOperator(owner);assert.equal((await local())[0].status,'cancelled');
  // Deletion tombstones for events never imported must not create phantom rows.
  remote={id:'unknown-deleted',status:'cancelled'};await syncCalendarForOperator(owner);assert.equal((await local()).length,1);
  // A rejected local insert must keep the old sync cursor so a later retry can import it.
  await db.query("update manager_calendar_connections set sync_token='before-failure'");
  remote={id:'new-phone-event',etag:'new',summary:'Spotkanie',start:{dateTime:'2026-12-18T16:00:00Z'},end:{dateTime:'2026-12-18T17:00:00Z'}};
  await db.exec("create function reject_calendar_import() returns trigger language plpgsql as $$begin raise exception 'storage unavailable';end$$;create trigger reject_calendar_import before insert on manager_calendar_events for each row execute function reject_calendar_import()");
  await assert.rejects(syncCalendarForOperator(owner));assert.equal((await db.query<{sync_token:string}>('select sync_token from manager_calendar_connections')).rows[0].sync_token,'before-failure');
  await db.exec('drop trigger reject_calendar_import on manager_calendar_events');await syncCalendarForOperator(owner);assert.equal((await local()).length,2);await syncCalendarForOperator(owner);assert.equal((await local()).length,2);
 }finally{globalThis.fetch=original;await db.close();}
});
