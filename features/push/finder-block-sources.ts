import 'server-only';
import type {createAdminClient} from '@/lib/supabase/admin';
import type {FilterResult} from '@/features/flip-finder/results';
import {sourceDomainMatchesSource} from '@/features/flip-finder/results';
import {qualifyBuildingType} from '@/features/flip-finder/building-type-qualification';
import {listingFreshness} from '@/features/flip-finder/publication-date';
import {groupPropertyResults,identityPairKey} from '@/features/flip-finder/property-identity';
import {normalizeListingIdentityEvidence} from '@/features/flip-finder/identity-evidence';
import {resolveListingUrl} from '@/features/listing-url';
import {finderBlockCandidates,trustedFacebookSaleMetadata} from './finder-blocks';
import type {FinderTopCandidate} from './finder-top';
type Db=ReturnType<typeof createAdminClient>;
const text=(v:unknown)=>typeof v==='string'?v:null;
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null;
/** Watcher includes listings outside Finder memberships. Read its own canonical
 * listings and metadata; never infer building/price from an opportunity score. */
export async function readUnifiedBlockCandidates(db:Db,owner:string,filterIds:string[],finder:FinderTopCandidate[],now:number):Promise<FinderTopCandidate[]> {
 const listings=await db.from('listings').select('id,title,description,price,area,rooms,building_type,original_url,status,lifecycle_status,manual_decision,last_seen_at,first_seen_at,city,district,address,images,cross_source_identity,identity_evidence').eq('source','facebook').eq('status','active').in('lifecycle_status',['ACTIVE','REVIEW']).order('last_seen_at',{ascending:false}).limit(1000);
 if(listings.error)throw new Error('BLOCK_WATCHER_READ_FAILED');
 const ids=(listings.data??[]).map(r=>String(r.id));
 const metadata=new Map<string,Record<string,unknown>>(),confirmations=new Map<string,string>();
 for(let offset=0;offset<ids.length;offset+=200){
  const chunk=ids.slice(offset,offset+200);
  const [m,c]=await Promise.all([
   db.from('listing_source_metadata').select('listing_id,metadata,source_post_url,collected_at').eq('source','facebook').in('listing_id',chunk).order('collected_at',{ascending:false}),
   db.from('finder_building_type_confirmations').select('listing_id,building_type').in('listing_id',chunk),
  ]);
  if(m.error||c.error)throw new Error('BLOCK_WATCHER_EVIDENCE_FAILED');
  for(const row of m.data??[])if(!metadata.has(row.listing_id))metadata.set(row.listing_id,row);
  for(const row of c.data??[])confirmations.set(row.listing_id,row.building_type);
 }
 const watcher=(listings.data??[]).flatMap(r=>{
  const saved=metadata.get(r.id),m=saved?.metadata as Record<string,unknown>|undefined;
  if(!trustedFacebookSaleMetadata(m)||m?.workflowStatus==='rejected'||['SOLD','REMOVED','UNAVAILABLE'].includes(String(m?.availability)))return [];
  const originalUrl=resolveListingUrl({source:'facebook',sourcePostUrl:text(saved?.source_post_url),originalUrl:text(r.original_url)});
  const building=qualifyBuildingType({structuredValue:r.building_type,title:text(r.title),description:text(r.description),operatorConfirmedType:confirmations.get(r.id)},['blok']);
  const price=num(r.price),area=num(r.area),images=Array.isArray(r.images)?r.images.filter((v:unknown):v is string=>typeof v==='string'):[];
  const seen=text(r.last_seen_at)??'',first=text(r.first_seen_at)??seen;
  const row:FilterResult={id:String(r.id),title:text(r.title),price,area,rooms:num(r.rooms),source:'facebook',originalUrl,buildingType:text(r.building_type),description:text(r.description),floor:null,totalFloors:null,ownership:null,images,thumbnailUrl:images[0]??null,city:text(r.city),district:text(r.district),address:text(r.address),locationText:[r.address,r.district,r.city].filter(Boolean).join(', ')||null,pricePerSqm:price&&area?price/area:null,listingStatus:'active',isActive:r.status==='active',decisionBucket:'REVIEW',lifecycleStatus:r.lifecycle_status==='ACTIVE'?'ACTIVE':'REVIEW',manualDecision:r.manual_decision==='REJECTED'?'REJECTED':r.manual_decision==='ACCEPTED'?'ACCEPTED':null,buildingQualification:building,verificationStale:listingFreshness(null,seen,now).verificationStale,sourceConflict:!sourceDomainMatchesSource('facebook',originalUrl),crossSourceIdentity:text(r.cross_source_identity),identityEvidence:normalizeListingIdentityEvidence(r.identity_evidence),firstSeenAt:first,lastSeenAt:seen,firstMatchedAt:first,lastMatchedAt:seen,previousPrice:null,currentPrice:price,isNew:false,hasPriceDrop:false,priceDropAmount:null,matchReasons:['watcher_block_rule'],unknownFields:[]};
  const candidates=finderBlockCandidates([row],filterIds[0]);
  for(const candidate of candidates){
   if(typeof m?.postId==='string'&&/^\d{5,30}$/.test(m.postId))candidate.aliases.push(`group:facebook-post:${m.postId}`);
   if(typeof m?.confirmedDuplicateGroupId==='string'&&/^[a-zA-Z0-9:_-]{1,100}$/.test(m.confirmedDuplicateGroupId))candidate.aliases.push(`group:facebook:${m.confirmedDuplicateGroupId}`);
  }
  return candidates;
 });
 const all=[...finder,...watcher],byId=new Map<string,FinderTopCandidate>();
 for(const c of all){const existing=byId.get(c.row.id);if(existing)existing.aliases=[...new Set([...existing.aliases,...c.aliases])];else byId.set(c.row.id,{...c,aliases:[...c.aliases]});}
 const [groups,decisions]=await Promise.all([
  db.from('finder_listing_identity_groups').select('listing_id,group_id').eq('owner_id',owner).in('search_filter_id',filterIds),
  db.from('finder_listing_identity_decisions').select('listing_a,listing_b').eq('owner_id',owner).in('search_filter_id',filterIds).eq('decision','not_link'),
 ]);
 if(groups.error||decisions.error)throw new Error('BLOCK_IDENTITY_READ_FAILED');
 const manual=new Map((groups.data??[]).map(r=>[r.listing_id,r.group_id]));
 const blocked=new Set((decisions.data??[]).map(r=>identityPairKey(r.listing_a,r.listing_b)));
 const grouped=groupPropertyResults([...byId.values()].map(c=>c.row),{crossPortalEvidence:false,manualGroupByListing:manual,blockedPairs:blocked});
 return grouped.map(row=>{
  const aliases=new Set<string>();for(const member of row.linkedListings)for(const alias of byId.get(member.id)?.aliases??[`listing:${member.id}`])aliases.add(alias);
  if(row.identityGroupId)aliases.add(`group:${row.identityGroupId}`);
  return {row:row as FilterResult,filterId:byId.get(row.id)!.filterId,aliases:[...aliases].sort().slice(0,100)};
 });
}
