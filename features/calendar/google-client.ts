export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const API = 'https://www.googleapis.com/calendar/v3';
export type GoogleCalendarEvent = {
  id: string; etag?: string; status?: string; summary?: string; description?: string; location?: string;
  start?: {dateTime?: string; date?: string; timeZone?: string}; end?: {dateTime?: string; date?: string; timeZone?: string};
  recurrence?: string[]; extendedProperties?: {private?: Record<string,string>};
};
export type GooglePage = { items: GoogleCalendarEvent[]; nextPageToken?: string; nextSyncToken?: string };
export type CalendarFields = {id:string;title:string;description:string;location:string;starts_at:string;ends_at:string;time_zone:string;kind?:string};
export class GoogleCalendarError extends Error {
  status:number; code:string;
  constructor(status:number, code:string) { super(code); this.status=status;this.code=code; }
}
export function googleEventId(managerId:string) { if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(managerId))throw new Error('INVALID_EVENT_ID'); return 'fm'+managerId.replaceAll('-','').toLowerCase(); }
export function googleEventBody(event:CalendarFields) {
  return {id:googleEventId(event.id),summary:event.title,description:event.description,location:event.location,start:{dateTime:event.starts_at,timeZone:event.time_zone},end:{dateTime:event.ends_at,timeZone:event.time_zone},extendedProperties:{private:{managerEventId:event.id,managerKind:event.kind??'other'}}};
}
export function googleTimedFields(event:GoogleCalendarEvent): Pick<CalendarFields,'title'|'description'|'location'|'starts_at'|'ends_at'|'time_zone'> {
  if(event.recurrence?.length||!event.start?.dateTime||!event.end?.dateTime)throw new GoogleCalendarError(422,'UNSUPPORTED_GOOGLE_EVENT');
  const start=new Date(event.start.dateTime),end=new Date(event.end.dateTime);
  if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start||end.getTime()-start.getTime()>7*86400000)throw new GoogleCalendarError(422,'INVALID_GOOGLE_EVENT_TIME');
  const title=event.summary?.trim();if(!title||title.length>200||(event.description?.length??0)>2000||(event.location?.length??0)>300)throw new GoogleCalendarError(422,'INVALID_GOOGLE_EVENT_FIELDS');
  return {title,description:event.description??'',location:event.location??'',starts_at:start.toISOString(),ends_at:end.toISOString(),time_zone:'Europe/Warsaw'};
}
export function createGoogleCalendarClient(token: (forceRefresh?:boolean)=>Promise<string>, options:{fetcher?:typeof fetch;signal?:AbortSignal}={}) {
  const fetcher=options.fetcher??fetch;
  async function request(path:string,init:RequestInit={},allow: number[]=[]) {
    if(!path.startsWith('/calendars')||path.includes('://'))throw new Error('INVALID_GOOGLE_PATH');
    for(let attempt=0;attempt<2;attempt++){
      const bearer=await token(attempt===1);const headers=new Headers(init.headers);headers.set('authorization',`Bearer ${bearer}`);headers.set('content-type','application/json');
      const response=await fetcher(API+path,{...init,headers,signal:options.signal??AbortSignal.timeout(10000),redirect:'error',cache:'no-store'});
      if(response.status===401&&attempt===0){await response.body?.cancel();continue;}
      if(allow.includes(response.status)){await response.body?.cancel();return {allowedStatus:response.status};}
      if(!response.ok){await response.body?.cancel();throw new GoogleCalendarError(response.status,'GOOGLE_CALENDAR_REQUEST_FAILED');}
      if(response.status===204)return {};
      const length=Number(response.headers.get('content-length'));if(length>2_000_000){await response.body?.cancel();throw new GoogleCalendarError(502,'GOOGLE_RESPONSE_TOO_LARGE');}
      const reader=response.body?.getReader();if(!reader)throw new GoogleCalendarError(502,'EMPTY_GOOGLE_RESPONSE');const chunks:Uint8Array[]=[];let size=0;
      try{while(true){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>2_000_000){await reader.cancel();throw new GoogleCalendarError(502,'GOOGLE_RESPONSE_TOO_LARGE');}chunks.push(item.value);}}finally{reader.releaseLock();}
      const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.byteLength;}
      let value:unknown;try{value=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new GoogleCalendarError(502,'INVALID_GOOGLE_RESPONSE');}
      if(!value||typeof value!=='object'||Array.isArray(value))throw new GoogleCalendarError(502,'INVALID_GOOGLE_RESPONSE');return value as Record<string,unknown>;
    }
    throw new GoogleCalendarError(401,'GOOGLE_AUTHORIZATION_REQUIRED');
  }
  const calendarPath=(id:string)=>'/calendars/'+encodeURIComponent(id);
  const eventPath=(calendar:string,id:string)=>calendarPath(calendar)+'/events/'+encodeURIComponent(id);
  function event(value:Record<string,unknown>):GoogleCalendarEvent {if(typeof value.id!=='string'||!value.id)throw new GoogleCalendarError(502,'INVALID_GOOGLE_EVENT');return value as GoogleCalendarEvent;}
  return {
    async createCalendar(){const result=await request('/calendars',{method:'POST',body:JSON.stringify({summary:'Flip Manager',description:'Terminy zapisane w Flip Managerze',timeZone:'Europe/Warsaw'})});if(typeof result.id!=='string')throw new GoogleCalendarError(502,'INVALID_CALENDAR');return result.id;},
    async get(calendar:string,id:string){const result=await request(eventPath(calendar,id),{},[404,410]);return 'allowedStatus'in result?null:event(result);},
    async insert(calendar:string,row:CalendarFields){const result=await request(calendarPath(calendar)+'/events?sendUpdates=none',{method:'POST',body:JSON.stringify(googleEventBody(row))},[409]);return 'allowedStatus'in result?null:event(result);},
    async update(calendar:string,id:string,row:CalendarFields,etag:string){const {id:_id,...body}=googleEventBody(row);void _id;return event(await request(eventPath(calendar,id)+'?sendUpdates=none',{method:'PATCH',headers:{'If-Match':etag},body:JSON.stringify(body)}));},
    async remove(calendar:string,id:string,etag:string){await request(eventPath(calendar,id)+'?sendUpdates=none',{method:'DELETE',headers:{'If-Match':etag}},[404,410]);},
    async list(calendar:string,syncToken:string|null,pageToken:string|null):Promise<GooglePage>{const query=new URLSearchParams({maxResults:'100',showDeleted:'true',singleEvents:'false'});if(syncToken)query.set('syncToken',syncToken);if(pageToken)query.set('pageToken',pageToken);const result=await request(calendarPath(calendar)+'/events?'+query);if(!Array.isArray(result.items)&&result.items!==undefined)throw new GoogleCalendarError(502,'INVALID_GOOGLE_PAGE');return {items:(result.items??[]) as GoogleCalendarEvent[],nextPageToken:typeof result.nextPageToken==='string'?result.nextPageToken:undefined,nextSyncToken:typeof result.nextSyncToken==='string'?result.nextSyncToken:undefined};},
  };
}
