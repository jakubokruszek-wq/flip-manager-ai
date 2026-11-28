import 'server-only';import{after}from'next/server';import{calendarConfigured}from'./google-auth';import{syncCalendarForOperator}from'./google-sync';
export function requestCalendarSync(ownerId:string):void{if(!calendarConfigured())return;after(async()=>{try{await syncCalendarForOperator(ownerId);}catch{console.warn('MANAGER_CALENDAR_SYNC_PENDING');}});}
