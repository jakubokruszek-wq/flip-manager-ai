import {requireOperator,operatorAuthorizationResponse}from '@/features/auth/operator';
import {listCalendarEvents,createCalendarEvent,calendarBody,calendarErrorResponse}from '@/features/calendar/server';
import {requestCalendarSync}from '@/features/calendar/sync-kick';
const headers={'Cache-Control':'private, no-store'};
export async function GET(request:Request){let actor;try{actor=await requireOperator();}catch(error){return operatorAuthorizationResponse(error);}try{const q=new URL(request.url).searchParams;return Response.json(await listCalendarEvents(actor.id,q.get('from')??'',q.get('to')??''),{headers});}catch(error){return calendarErrorResponse(error);}}
export async function POST(request:Request){let actor;try{actor=await requireOperator();}catch(error){return operatorAuthorizationResponse(error);}try{const event=await createCalendarEvent(actor.id,await calendarBody(request));requestCalendarSync(actor.id);return Response.json({event},{status:201,headers});}catch(error){return calendarErrorResponse(error);}}
