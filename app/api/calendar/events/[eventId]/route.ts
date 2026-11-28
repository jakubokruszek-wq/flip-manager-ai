import {requireOperator,operatorAuthorizationResponse}from '@/features/auth/operator';
import {updateCalendarEvent,calendarBody,calendarErrorResponse}from '@/features/calendar/server';
import {requestCalendarSync}from '@/features/calendar/sync-kick';
async function change(request:Request,eventId:string,owner:string,cancel:boolean){try{const event=await updateCalendarEvent(owner,eventId,await calendarBody(request),cancel);requestCalendarSync(owner);return Response.json({event},{headers:{'Cache-Control':'private, no-store'}});}catch(error){return calendarErrorResponse(error);}}
export async function PATCH(request:Request,{params}:{params:Promise<{eventId:string}>}){let actor;try{actor=await requireOperator();}catch(error){return operatorAuthorizationResponse(error);}return change(request,(await params).eventId,actor.id,false);}
export async function DELETE(request:Request,{params}:{params:Promise<{eventId:string}>}){let actor;try{actor=await requireOperator();}catch(error){return operatorAuthorizationResponse(error);}return change(request,(await params).eventId,actor.id,true);}
