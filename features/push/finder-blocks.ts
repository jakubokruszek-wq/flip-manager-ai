import type {FilterResult} from '@/features/flip-finder/results';
import type {FinderTopCandidate} from './finder-top';
import type {PushPayload} from './types';
export const BLOCK_PRICE_LIMIT=6100;
export function isConfirmedBlockBargain(row:FilterResult):boolean {
 const b=row.buildingQualification;
 return row.isActive&&row.decisionBucket!=='REJECTED'&&row.manualDecision!=='REJECTED'
  &&!['STALE','ARCHIVED','REJECTED'].includes(row.lifecycleStatus??'')&&!row.sourceConflict&&!row.verificationStale
  &&typeof row.price==='number'&&Number.isFinite(row.price)&&row.price>=10000
  &&typeof row.area==='number'&&Number.isFinite(row.area)&&row.area>0
  &&row.price/row.area>=500&&row.price/row.area<BLOCK_PRICE_LIMIT
  &&!!b&&b.type==='blok'&&!!b.source&&(b.status==='confirmed'||b.status==='not_required');
}
export function finderBlockCandidates(rows:readonly FilterResult[],filterId:string):FinderTopCandidate[] {
 return rows.filter(isConfirmedBlockBargain).map(row=>({row,filterId,aliases:[...new Set([
  `listing:${row.id}`,...(row.linkedListings??[]).map(r=>`listing:${r.id}`),...(row.identityGroupId?[`group:${row.identityGroupId}`]:[])
 ])].sort().slice(0,100)})).sort((a,b)=>a.row.price!/a.row.area!-b.row.price!/b.row.area!||a.row.id.localeCompare(b.row.id));
}
export function finderBlockPayload(candidate:FinderTopCandidate,eventId:string):PushPayload {
 const r=candidate.row,ppm=Math.floor(r.price!/r.area!*100)/100;
 return {title:`Blok poniżej 6100 zł/m² · ${r.source==='facebook'?'Watcher':'Finder'}`,body:`${Math.round(r.price!).toLocaleString('pl-PL')} zł · ${r.area} m² · ${ppm.toLocaleString('pl-PL',{maximumFractionDigits:2})} zł/m² · blok potwierdzony`,icon:'/icons/flip-manager-192.png',badge:'/icons/notification-badge.png',tag:`finder-block:${eventId}`,data:{listingId:r.id,url:`/deals/${encodeURIComponent(r.id)}`,eventType:'confirmed_block_bargain'}};
}
export function trustedFacebookSaleMetadata(metadata:unknown):boolean {
 if(!metadata||typeof metadata!=='object')return false;
 const m=metadata as Record<string,unknown>,q=m.priceQuality as Record<string,unknown>|undefined;
 return m.listingIntent==='SELL_PROPERTY'&&m.workflowStatus!=='rejected'&&!['SOLD','REMOVED','UNAVAILABLE'].includes(String(m.availability))&&(!m.propertyType||['APARTMENT','UNKNOWN'].includes(String(m.propertyType)))&&!!q&&['VERIFIED','LIKELY'].includes(String(q.status))&&q.category==='SALE_PRICE'&&q.conflict!==true&&['POST_TEXT','STRUCTURED','MANUAL'].includes(String(q.source));
}
