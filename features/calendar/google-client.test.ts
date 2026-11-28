import assert from 'node:assert/strict';
import test from 'node:test';
import {createGoogleCalendarClient,googleEventBody,googleEventId,googleTimedFields,GoogleCalendarError} from './google-client.ts';
const id='11111111-1111-4111-8111-111111111111';
const row={id,title:'Notariusz',description:'Dokumenty',location:'Łódź',starts_at:'2026-12-15T16:00:00Z',ends_at:'2026-12-15T17:00:00Z',time_zone:'Europe/Warsaw',kind:'notary'};
test('Google retries use stable IDs, conditional updates and a single token refresh',async()=>{
 const calls:Array<{url:string;init:RequestInit}>=[];const tokens:boolean[]=[];
 const replies=[new Response(null,{status:401}),Response.json({id:googleEventId(id),etag:'new'}),new Response(null,{status:409}),new Response(null,{status:412}),new Response(null,{status:404})];
 const client=createGoogleCalendarClient(async force=>{tokens.push(!!force);return 'test-token';},{fetcher:(async(url,init)=>{calls.push({url:String(url),init:init!});return replies.shift()!;}) as typeof fetch});
 assert.equal((await client.insert('own/calendar',row))?.etag,'new');assert.deepEqual(tokens,[false,true]);
 assert.equal(await client.insert('own/calendar',row),null);
 await assert.rejects(client.update('own/calendar',googleEventId(id),row,'old'),(e:unknown)=>e instanceof GoogleCalendarError&&e.status===412);
 assert.equal(new Headers(calls[3].init.headers).get('if-match'),'old');
 await client.remove('own/calendar',googleEventId(id),'old');
 assert(calls.every(c=>c.url.startsWith('https://www.googleapis.com/calendar/v3/calendars/own%2Fcalendar/')));
 assert.equal(JSON.parse(String(calls[0].init.body)).id,JSON.parse(String(calls[1].init.body)).id);
 assert.equal(googleEventBody(row).extendedProperties.private.managerEventId,id);
});
test('delta requests retain deletions and omit incompatible filters; unsupported event shapes are rejected',async()=>{
 let called='';const client=createGoogleCalendarClient(async()=> 'test',{fetcher:(async(url)=>{called=String(url);return Response.json({items:[],nextSyncToken:'next'});}) as typeof fetch});
 await client.list('own','delta','page');const url=new URL(called);assert.equal(url.searchParams.get('syncToken'),'delta');assert.equal(url.searchParams.get('pageToken'),'page');assert.equal(url.searchParams.get('showDeleted'),'true');assert(!url.searchParams.has('timeMin'));assert(!url.searchParams.has('privateExtendedProperty'));
 assert.throws(()=>googleTimedFields({id,start:{date:'2026-12-15'},end:{date:'2026-12-16'}}));
 assert.throws(()=>googleTimedFields({id,summary:'Event',start:{dateTime:row.starts_at},end:{dateTime:row.ends_at},recurrence:['RRULE:FREQ=DAILY']}));
});
