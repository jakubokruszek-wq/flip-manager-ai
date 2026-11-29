import 'server-only';
import {randomUUID}from'node:crypto';
import{createAdminClient}from'@/lib/supabase/admin';
import{getCalendarToken,calendarConfigured}from'./google-auth';
import{createGoogleCalendarClient,googleEventId,googleTimedFields,GoogleCalendarError,type GoogleCalendarEvent,type CalendarFields}from'./google-client';
import{CALENDAR_UUID}from'./model';
import{googleImportRow,mappedGoogleEvent}from'./google-import';
type StoredEvent=CalendarFields&{owner_id:string;status:string;version:number;google_event_id:string|null;google_etag:string|null;google_synced_version:number;google_conflict:GoogleCalendarEvent|null};
const safeError=(error:unknown)=>error instanceof GoogleCalendarError&&error.status===412?'Wydarzenie zmieniono równocześnie w Google. Wybierz wersję do zachowania.':'Nie udało się zsynchronizować z Google. Wydarzenie pozostaje zapisane w Managerze.';
export function googleBusinessChanged(row:StoredEvent,remote:GoogleCalendarEvent):boolean{if(remote.status==='cancelled')return row.status!=='cancelled';const f=googleTimedFields(remote);return row.status!=='active'||row.title!==f.title||row.description!==f.description||row.location!==f.location||Date.parse(row.starts_at)!==Date.parse(f.starts_at)||Date.parse(row.ends_at)!==Date.parse(f.ends_at);}
export function googleConflictRequired(row:StoredEvent,remote:GoogleCalendarEvent):boolean{return row.version>row.google_synced_version&&!!row.google_event_id&&row.google_etag!==remote.etag;}
export async function syncCalendarForOperator(owner:string){
 if(!calendarConfigured())return{status:'not_connected',pushed:0,pulled:0,conflicts:0};
 const db=createAdminClient();const initial=await db.from('manager_calendar_connections').select('*').eq('owner_id',owner).maybeSingle();if(initial.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');if(!initial.data?.connected_at||initial.data.reauthorization_required)return{status:'not_connected',pushed:0,pulled:0,conflicts:0};
 const lease=randomUUID(),now=new Date().toISOString(),deadline=Date.now()+40000;
 const locked=await db.from('manager_calendar_connections').update({synclease_id:lease,synclease_until:new Date(Date.now()+90000).toISOString()}).eq('owner_id',owner).or(`synclease_until.is.null,synclease_until.lt.${now}`).select('*').maybeSingle();if(locked.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');if(!locked.data)return{status:'busy',pushed:0,pulled:0,conflicts:0};
 let connection=locked.data;let pushed=0,pulled=0,conflicts=0;let pending=false;
 const client=createGoogleCalendarClient(force=>getCalendarToken(owner,force));
 const saveConnection=async(patch:Record<string,unknown>)=>{const r=await db.from('manager_calendar_connections').update(patch).eq('owner_id',owner).eq('synclease_id',lease);if(r.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');connection={...connection,...patch};};
 const ack=async(row:StoredEvent,remote:GoogleCalendarEvent|null)=>{const r=await db.from('manager_calendar_events').update({google_event_id:remote?.id??row.google_event_id,google_etag:remote?.etag??null,google_synced_version:row.version,google_last_error:null,google_conflict:null}).eq('owner_id',owner).eq('id',row.id);if(r.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');};
 const conflict=async(row:StoredEvent,remote:GoogleCalendarEvent)=>{const r=await db.from('manager_calendar_events').update({google_conflict:remote,google_last_error:'Wydarzenie zmieniono w Managerze i Google. Wybierz wersję do zachowania.'}).eq('owner_id',owner).eq('id',row.id);if(r.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');conflicts++;};
 try{
  if(!connection.calendar_id){const id=await client.createCalendar();await saveConnection({calendar_id:id,sync_token:null,sync_page_token:null,sync_page_base_token:null});}
  const calendar=connection.calendar_id as string;
  const all=await db.from('manager_calendar_events').select('*').eq('owner_id',owner).eq('sync_pending',true).is('google_conflict',null).order('updated_at').limit(100);if(all.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');if(all.data.length===100)pending=true;const pendingRows=(all.data as StoredEvent[]).filter(r=>r.version>r.google_synced_version&&!r.google_conflict);
  for(const row of pendingRows){if(Date.now()>deadline){pending=true;break;}try{
   if(!row.google_event_id){if(row.status==='cancelled'){await ack(row,null);continue;}let remote=await client.insert(calendar,row);if(!remote){remote=await client.get(calendar,googleEventId(row.id));if(!remote||remote.extendedProperties?.private?.managerEventId!==row.id)throw Error('CALENDAR_ID_CONFLICT');if(googleBusinessChanged(row,remote)){await conflict(row,remote);continue;}}await ack(row,remote);pushed++;continue;}
   const remote=await client.get(calendar,row.google_event_id);
   if(!remote||remote.status==='cancelled'){if(row.status==='cancelled'){await ack(row,remote);continue;}await conflict(row,remote??{id:row.google_event_id,status:'cancelled'});continue;}
   if(!mappedGoogleEvent(owner,calendar,row.id,remote))throw Error('CALENDAR_ID_CONFLICT');
   if(googleConflictRequired(row,remote)){await conflict(row,remote);continue;}
   if(row.status==='cancelled'){if(!remote.etag)throw Error('CALENDAR_ETAG_MISSING');await client.remove(calendar,remote.id,remote.etag);await ack(row,{...remote,status:'cancelled'});}else{if(!remote.etag)throw Error('CALENDAR_ETAG_MISSING');await ack(row,await client.update(calendar,remote.id,row,remote.etag));}pushed++;
  }catch(error){await db.from('manager_calendar_events').update({google_last_error:safeError(error)}).eq('owner_id',owner).eq('id',row.id);pending=true;}}
  let pageToken=connection.sync_page_token as string|null;let base=pageToken?connection.sync_page_base_token as string|null:connection.sync_token as string|null;
  for(let page=0;page<10&&Date.now()<deadline;page++){
   let batch;try{batch=await client.list(calendar,base,pageToken);}catch(error){if(error instanceof GoogleCalendarError&&error.status===410){base=null;pageToken=null;await saveConnection({sync_token:null,sync_page_token:null,sync_page_base_token:null});continue;}throw error;}
   for(const remote of batch.items){if(!remote.id)continue;const found=await db.from('manager_calendar_events').select('*').eq('owner_id',owner).eq('google_event_id',remote.id).maybeSingle();if(found.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');let row=found.data as StoredEvent|null;
    if(!row){
     // An app-created event may have reached Google before its local ACK was
     // persisted. Recover that mapping instead of importing a second copy.
     const managerId=remote.extendedProperties?.private?.managerEventId;
     if(managerId&&CALENDAR_UUID.test(managerId)){
      const original=await db.from('manager_calendar_events').select('*').eq('owner_id',owner).eq('id',managerId).maybeSingle();
      if(original.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');
      if(original.data&&(!original.data.google_event_id||original.data.google_event_id===remote.id)){
       row=original.data as StoredEvent;
       if(!row.google_event_id){
        const recovery=await db.from('manager_calendar_events').update({google_event_id:remote.id}).eq('owner_id',owner).eq('id',row.id).is('google_event_id',null);
        if(recovery.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');
        row={...row,google_event_id:remote.id};
        if(!googleBusinessChanged(row,remote)){await ack(row,remote);continue;}
       }
      }
     }
     if(!row){
      let imported;
      try{imported=googleImportRow(owner,calendar,remote);}catch(error){if(error instanceof GoogleCalendarError&&error.status===422)continue;throw error;}
      if(!imported)continue;
      const created=await db.from('manager_calendar_events').insert(imported);
      if(created.error){
       if(created.error.code!=='23505')throw Error('CALENDAR_STORAGE_UNAVAILABLE');
       const existing=await db.from('manager_calendar_events').select('*').eq('owner_id',owner).eq('google_event_id',remote.id).maybeSingle();
       if(existing.error||!existing.data)throw Error('CALENDAR_IMPORT_CONFLICT');
       row=existing.data as StoredEvent;
      }else{pulled++;continue;}
     }
    }
    if(remote.etag&&remote.etag===row.google_etag)continue;
    if(googleConflictRequired(row,remote)){await conflict(row,remote);continue;}
    try{const changed=googleBusinessChanged(row,remote);const patch=remote.status==='cancelled'?{status:'cancelled'}:{...googleTimedFields(remote),status:'active'};const r=await db.from('manager_calendar_events').update({...patch,google_etag:remote.etag??null,google_synced_version:row.version+(changed?1:0),google_last_error:null,google_conflict:null}).eq('owner_id',owner).eq('id',row.id).eq('version',row.version).select('id').maybeSingle();if(r.error)throw Error('CALENDAR_STORAGE_UNAVAILABLE');if(!r.data)throw Error('CALENDAR_CONCURRENT_EDIT');if(changed)pulled++;}catch{await conflict(row,remote);}
   }
   if(batch.nextPageToken){pageToken=batch.nextPageToken;await saveConnection({sync_page_token:pageToken,sync_page_base_token:base});}else{await saveConnection({sync_token:batch.nextSyncToken??base,sync_page_token:null,sync_page_base_token:null});pageToken=null;break;}
  }
  if(pageToken)pending=true;
  await saveConnection({last_synced_at:new Date().toISOString(),last_error:pending?'Część wydarzeń czeka na synchronizację.':null});
  return{status:pending?'pending':'synced',pushed,pulled,conflicts,lastSyncedAt:connection.last_synced_at};
 }catch(error){await saveConnection({last_error:safeError(error)});throw error;}finally{await db.from('manager_calendar_connections').update({synclease_until:null,synclease_id:null}).eq('owner_id',owner).eq('synclease_id',lease);}
}
export async function resolveCalendarConflict(owner:string,eventId:string,version:number,resolution:'app'|'google'){
 if(!CALENDAR_UUID.test(eventId)||!Number.isSafeInteger(version)||!['app','google'].includes(resolution))throw Error('INVALID_CONFLICT');
 const db=createAdminClient();const [event,connection]=await Promise.all([db.from('manager_calendar_events').select('*').eq('owner_id',owner).eq('id',eventId).eq('version',version).maybeSingle(),db.from('manager_calendar_connections').select('calendar_id').eq('owner_id',owner).maybeSingle()]);const row=event.data as StoredEvent|null;const calendar=connection.data?.calendar_id;if(event.error||connection.error||!row?.google_event_id||!row.google_conflict||!calendar)throw Error('CONFLICT_CHANGED');
 // Resolving a conflict only changes the local outbox. The synchronizer owns
 // provider writes under its per-owner lease and uses the accepted remote ETag.
 const client=createGoogleCalendarClient(force=>getCalendarToken(owner,force));
 const remote=await client.get(calendar,row.google_event_id)??{id:row.google_event_id,status:'cancelled'};
 if(resolution==='app'){
  const deleted=remote.status==='cancelled';
  if(deleted&&row.status!=='cancelled')throw Error('GOOGLE_EVENT_DELETED_CREATE_NEW');
  const r=await db.from('manager_calendar_events').update({google_conflict:null,google_last_error:null,google_event_id:deleted?null:remote.id,google_etag:remote.etag??null,google_synced_version:0}).eq('owner_id',owner).eq('id',eventId).eq('version',version).select('id').maybeSingle();
  if(r.error||!r.data)throw Error('CONFLICT_CHANGED');
 }else{
  const changed=googleBusinessChanged(row,remote);const patch=remote.status==='cancelled'?{status:'cancelled'}:{...googleTimedFields(remote),status:'active'};
  const r=await db.from('manager_calendar_events').update({...patch,google_conflict:null,google_last_error:null,google_etag:remote.etag??null,google_synced_version:version+(changed?1:0)}).eq('owner_id',owner).eq('id',eventId).eq('version',version).select('id').maybeSingle();
  if(r.error||!r.data)throw Error('CONFLICT_CHANGED');
 }
 return syncCalendarForOperator(owner);
}
