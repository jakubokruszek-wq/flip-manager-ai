import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {savedCutoff} from '../saved-cleanup';
import {FACEBOOK_IMAGE_BUCKET} from './facebook-image-storage';

export const HISTORY_RETENTION_DAYS=30;
export type HistoryScope='history'|'facebook'|'finder_all';
export type HistoryCleanupPlan={before:string;token:string;total:number;protectedCount:number;listingIds:string[];protectedIds:string[];reports:number;batches:number;compactedImports:number;applied:boolean;imageCleanupPending?:boolean};
export async function cleanupHistory(input:{before:string;scope:HistoryScope;device?:string;source?:string;apply?:boolean;token?:string}):Promise<HistoryCleanupPlan>{
 const before=savedCutoff(input.before);
 const db=createAdminClient();
 const result=await db.rpc('cleanup_listing_history',{p_before:before,p_scope:input.scope,p_device:input.device??null,p_source:input.source??null,p_apply:input.apply===true,p_expected:input.token??null});
 if(result.error||!result.data)throw new Error(result.error?.message??'HISTORY_CLEANUP_UNAVAILABLE');
 const plan={...result.data,before} as HistoryCleanupPlan;
 if(input.apply)plan.imageCleanupPending=(await removeHistoryImages(db))>=4000;
 return plan;
}
/** An unacknowledged Storage failure keeps the garbage queue for the next run. */
export async function removeHistoryImages(db=createAdminClient()):Promise<number>{
 let removed=0;
 for(let batch=0;batch<20;batch++){
  const candidates=await db.rpc('history_storage_garbage_candidates',{p_limit:200});
  if(candidates.error)throw new Error('HISTORY_IMAGE_CLEANUP_RETRY');
  const paths=(Array.isArray(candidates.data)?candidates.data:[]).map((row:{path:string})=>row.path);
  if(!paths.length)break;
  const deletion=await db.storage.from(FACEBOOK_IMAGE_BUCKET).remove(paths);
  if(deletion.error)throw new Error('HISTORY_IMAGE_CLEANUP_RETRY');
  // PostgREST encodes .in() into the request URL. A 200-file batch of
  // real 130-character paths exceeds the proxy URL limit; acknowledge
  // smaller groups after the Storage API has removed the whole batch.
  for(let offset=0;offset<paths.length;offset+=25){
   const acknowledged=await db.from('history_storage_garbage').delete().in('path',paths.slice(offset,offset+25));
   if(acknowledged.error)throw new Error('HISTORY_IMAGE_CLEANUP_RETRY');
  }
  removed+=paths.length;
 }
 return removed;
}
export async function runHistoryRetention(){
 const before=new Date(Date.now()-HISTORY_RETENTION_DAYS*86400000).toISOString();
 const plan=await cleanupHistory({before,scope:'history'});
 const result=await cleanupHistory({before,scope:'history',apply:true,token:plan.token});
 return {retentionDays:HISTORY_RETENTION_DAYS,deleted:result.total,reports:result.reports,batches:result.batches,protected:result.protectedCount};
}
