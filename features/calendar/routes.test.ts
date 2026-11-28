import assert from 'node:assert/strict';
import test,{mock} from 'node:test';
let denied=0;const calls:unknown[][]=[];
mock.module('@/features/auth/operator',{namedExports:{requireOperator:async()=>{if(denied)throw Error('denied');return{id:'actual-owner'};},operatorAuthorizationResponse:()=>Response.json({message:'Unauthorized'},{status:denied})}});
mock.module('@/features/calendar/server',{namedExports:{listCalendarEvents:async(...args:unknown[])=>{calls.push(args);return{events:[]};},createCalendarEvent:async(...args:unknown[])=>{calls.push(args);return{id:'event'};},updateCalendarEvent:async(...args:unknown[])=>{calls.push(args);return{id:'event'};},calendarBody:async(r:Request)=>r.json(),calendarErrorResponse:()=>Response.json({message:'Unavailable'},{status:503})}});
mock.module('@/features/calendar/sync-kick',{namedExports:{requestCalendarSync:()=>{}}});
const list=await import('../../app/api/calendar/events/route.ts');
const item=await import('../../app/api/calendar/events/[eventId]/route.ts');
test('calendar reads and writes authenticate before data access and use the session owner, never a supplied owner',async()=>{
 for(const status of [401,403]){denied=status;calls.length=0;assert.equal((await list.GET(new Request('https://test/api/calendar/events'))).status,status);assert.equal((await list.POST(new Request('https://test/api/calendar/events',{method:'POST',body:'invalid'}))).status,status);assert.equal((await item.DELETE(new Request('https://test/api/calendar/events/event',{method:'DELETE'}),{params:Promise.resolve({eventId:'event'})})).status,status);assert.equal(calls.length,0);}
 denied=0;calls.length=0;await list.POST(new Request('https://test/api/calendar/events',{method:'POST',body:JSON.stringify({owner_id:'forged-owner'})}));assert.equal(calls[0][0],'actual-owner');
 await item.PATCH(new Request('https://test/api/calendar/events/event',{method:'PATCH',body:JSON.stringify({owner_id:'forged-owner',version:1})}),{params:Promise.resolve({eventId:'event'})});assert.equal(calls[1][0],'actual-owner');assert.equal(calls[1][1],'event');
});
