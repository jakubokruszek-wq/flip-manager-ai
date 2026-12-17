begin;
-- Payload-free garbage queue: Storage files must be removed through its API,
-- not by deleting storage.objects metadata.
create table public.history_storage_garbage(path text primary key, queued_at timestamptz not null default now());
alter table public.history_storage_garbage enable row level security;
revoke all on public.history_storage_garbage from public,anon,authenticated;
grant select,insert,delete on public.history_storage_garbage to service_role;

-- Small deletion events synchronize Manager → phone without retaining offers.
create table public.history_cleanup_events(id bigint generated always as identity primary key,device_id uuid,source_id text,before_at timestamptz not null,include_unknown boolean not null default false,created_at timestamptz not null default now());
alter table public.history_cleanup_events enable row level security;
revoke all on public.history_cleanup_events from public,anon,authenticated;
grant select on public.history_cleanup_events to service_role;
create function public.history_cleanup_events_for_device(p_device uuid,p_after bigint default 0) returns table(id bigint,source_id text,before_at timestamptz,include_unknown boolean)
language sql security definer set search_path=pg_catalog,public as $$
 select e.id,e.source_id,e.before_at,e.include_unknown from public.history_cleanup_events e where (e.device_id is null or e.device_id=p_device) and e.id>p_after order by e.id limit 100
$$;
revoke all on function public.history_cleanup_events_for_device(uuid,bigint) from public,anon,authenticated;
grant execute on function public.history_cleanup_events_for_device(uuid,bigint) to service_role;

create function public.history_source_matches(p_url text,p_source text) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select p_source is null or case when p_source like 'profile:%'
 then split_part(regexp_replace(coalesce(p_url,''),'^https://(www\.|m\.)?facebook\.com/',''), '/',1)=substring(p_source from 9)
 else split_part(regexp_replace(coalesce(p_url,''),'^https://(www\.|m\.)?facebook\.com/',''), '/',1)='groups'
 and split_part(regexp_replace(coalesce(p_url,''),'^https://(www\.|m\.)?facebook\.com/',''), '/',2)=p_source end
$$;
revoke all on function public.history_source_matches(text,text) from public,anon,authenticated;
grant execute on function public.history_source_matches(text,text) to service_role;

-- Extract once per JSON document; never compare every object against every listing.
create function public.history_image_paths(p_value jsonb) returns table(path text)
language sql immutable set search_path=pg_catalog as $$
 select distinct substring(value #>> '{}' from '/storage/v1/object/(?:public|sign)/facebook-watcher-images/([^?"[:space:]]+)')
 from jsonb_path_query(coalesce(p_value,'null'::jsonb),'strict $.** ? (@.type() == "string")') value
 where (value #>> '{}') like '%/storage/v1/object/%/facebook-watcher-images/%'
$$;
revoke all on function public.history_image_paths(jsonb) from public,anon,authenticated;
grant execute on function public.history_image_paths(jsonb) to service_role;

-- Scoped, read-only preview and atomic deletion share exactly the same predicate.
-- Public callers never choose a device: the mobile route binds it to its token.
create function public.cleanup_listing_history(p_before timestamptz,p_scope text default 'history',p_device uuid default null,p_source text default null,p_apply boolean default false,p_expected text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare ids uuid[]; kept uuid[]; signature text; report_count bigint; batch_count bigint; import_count bigint; deleted_count bigint;
begin
 if p_before is null or p_before<='1970-01-01'::timestamptz or p_before>now() or p_scope not in('history','facebook','finder_all')
   or (p_device is not null and p_scope<>'facebook') or (p_source is not null and p_source !~ '^(profile:[0-9]{5,30}|[A-Za-z0-9_.-]{1,100})$') then raise exception 'INVALID_CLEANUP_SCOPE'; end if;
 if p_apply then
  lock table public.source_scans,public.facebook_scan_jobs,public.olx_scan_jobs,public.listings,public.listing_source_metadata,public.properties,public.deals,public.collector_imports,public.listing_filter_matches in share row exclusive mode;
 end if;
 if exists(select 1 from public.source_scans where status in('pending','running'))
 or exists(select 1 from public.facebook_scan_jobs where status in('queued','claimed','running'))
 or exists(select 1 from public.olx_scan_jobs where status in('queued','claimed','running')) then raise exception 'ACTIVE_HISTORY_WORK'; end if;
 with candidates as (
  select l.id, (exists(select 1 from public.properties p where p.listing_id=l.id)
    or exists(select 1 from public.deals d where d.listing_id=l.id)
    or coalesce(l.manual_decision,'')='ACCEPTED'
    or exists(select 1 from public.listing_source_metadata m where m.listing_id=l.id and (m.metadata->>'workflowStatus' in('interesting','crm') or m.metadata ? 'crmPropertyId'))
    or (p_scope='history' and exists(select 1 from public.listing_filter_matches fm where fm.listing_id=l.id and (fm.is_current_match or fm.match_reasons @> '["review"]'::jsonb)))
    or (p_scope='facebook' and (l.source<>'facebook' or exists(select 1 from public.listing_source_metadata m where m.listing_id=l.id and (m.source<>'facebook' or m.metadata @> '{"crossSourceMatch":true}'::jsonb))))) protected
  from public.listings l where coalesce(l.archived_at,l.created_at)<p_before
   and (p_scope<>'facebook' or l.source='facebook' or exists(select 1 from public.listing_source_metadata m where m.listing_id=l.id and m.source='facebook'))
   and (p_scope<>'history' or l.lifecycle_status in('ARCHIVED','STALE','REJECTED','REMOVED','DUPLICATE'))
   and (p_device is null or exists(select 1 from public.collector_imports i where i.listing_id=l.id and i.device_id=p_device))
   and (p_source is null or exists(select 1 from public.listing_source_metadata m where m.listing_id=l.id and m.source='facebook' and public.history_source_matches(m.source_post_url,p_source)))
 ) select coalesce(array_agg(id order by id) filter(where not protected),'{}'),coalesce(array_agg(id order by id) filter(where protected),'{}') into ids,kept from candidates;
 select count(*) into report_count from public.collector_mobile_scan_reports where received_at<p_before and (p_device is null or device_id=p_device) and (p_source is null or source_id=p_source);
 select count(*) into batch_count from public.collector_scan_batches where received_at<p_before and status not in('received','processing','running') and (p_device is null or device_id=p_device) and (p_source is null or source_id=p_source);
 signature:=md5(p_before::text||':'||p_scope||':'||coalesce(p_device::text,'all')||':'||coalesce(p_source,'all')||':'||array_to_string(ids,',')||':'||array_to_string(kept,',')||':'||report_count||':'||batch_count);
 if p_apply then
  if p_expected is distinct from signature then raise exception 'CLEANUP_PREVIEW_CHANGED'; end if;
  -- Collect only paths in our own bucket, before cascading away their owners.
  insert into public.history_storage_garbage(path)
   select distinct path from (
    select h.path from public.listings l cross join lateral public.history_image_paths(l.images) h where l.id=any(ids)
    union select h.path from public.collector_imports i cross join lateral public.history_image_paths(i.payload->'imageUrls') h where i.listing_id=any(ids)
    union select o.name from storage.objects o where o.bucket_id='facebook-watcher-images' and split_part(o.name,'/',1)='facebook'
      and split_part(o.name,'/',2) in(select l.id::text from public.listings l where l.id=any(ids) and l.source='facebook')
   ) q where path is not null on conflict do nothing;
  insert into public.facebook_watcher_removed_posts(post_id)
   select distinct post_id from (
    select substring(coalesce(m.source_post_url,l.original_url) from '/(?:posts|permalink)/([A-Za-z0-9]+)') post_id
    from public.listings l left join public.listing_source_metadata m on m.listing_id=l.id and m.source='facebook' where l.id=any(ids) and l.source='facebook'
   ) q where post_id ~ '^(?:[0-9]{5,30}|pfbid[A-Za-z0-9]{10,180})$' on conflict do nothing;
  -- Preserve only replay receipts, not duplicated descriptions/photos/results.
  update public.collector_imports set payload='{}'::jsonb,result=jsonb_build_object('removed',listing_id=any(ids)),error_message=null
   where (listing_id=any(ids) or (created_at<p_before and (p_device is null or device_id=p_device) and public.history_source_matches(source_post_url,p_source)))
    and (payload<>'{}'::jsonb or error_message is not null or listing_id=any(ids));
  get diagnostics import_count=row_count;
  delete from public.listings where id=any(ids);get diagnostics deleted_count=row_count;
  if p_scope<>'history' or deleted_count>0 or report_count>0 or batch_count>0 then
   insert into public.history_cleanup_events(device_id,source_id,before_at,include_unknown) values(p_device,p_source,p_before,p_before>now()-interval '5 minutes');
  end if;
  delete from public.history_cleanup_events where created_at<now()-interval '14 days';
  delete from public.collector_mobile_scan_reports where received_at<p_before and (p_device is null or device_id=p_device) and (p_source is null or source_id=p_source);
  delete from public.collector_scan_batches where received_at<p_before and status not in('received','processing','running') and (p_device is null or device_id=p_device) and (p_source is null or source_id=p_source);
 end if;
 return jsonb_build_object('before',p_before,'token',signature,'total',cardinality(ids),'protectedCount',cardinality(kept),'listingIds',to_jsonb(ids),'protectedIds',to_jsonb(kept),'reports',report_count,'batches',batch_count,'compactedImports',coalesce(import_count,0),'applied',p_apply);
end $$;
revoke all on function public.cleanup_listing_history(timestamptz,text,uuid,text,boolean,text) from public,anon,authenticated;
grant execute on function public.cleanup_listing_history(timestamptz,text,uuid,text,boolean,text) to service_role;

-- Profiles use pfbid post identities as well as numeric IDs.
alter table public.facebook_watcher_removed_posts drop constraint facebook_watcher_removed_posts_post_id_check;
alter table public.facebook_watcher_removed_posts add constraint facebook_watcher_removed_posts_post_id_check check(post_id ~ '^(?:[0-9]{5,30}|pfbid[A-Za-z0-9]{10,180})$');
create or replace function public.guard_removed_facebook_post() returns trigger language plpgsql set search_path=pg_catalog,public as $$
declare p text;
begin
 if new.source='facebook' then
  p:=coalesce(substring(new.original_url from '/(?:posts|permalink)/([A-Za-z0-9]+)'),substring(new.external_listing_id from '^(?:facebook:post:)?([0-9]{5,30}|pfbid[A-Za-z0-9]{10,180})$'));
  if p is not null and exists(select 1 from public.facebook_watcher_removed_posts where post_id=p) then raise exception 'FACEBOOK_POST_REMOVED'; end if;
 end if;return new;
end $$;

-- Recheck references immediately before Storage API removal. Also collect old
-- orphans (e.g. an interrupted upload) so failed cleanup is retried daily.
create function public.history_storage_garbage_candidates(p_limit integer default 200) returns table(path text)
language sql security definer set search_path=pg_catalog,public,storage as $$
 with refs as materialized (
  select path from public.listings l cross join lateral public.history_image_paths(l.images)
  union select path from public.properties p cross join lateral public.history_image_paths(to_jsonb(p))
  union select path from public.listing_source_metadata m cross join lateral public.history_image_paths(m.metadata)
  union select path from public.collector_imports i cross join lateral public.history_image_paths(i.payload->'imageUrls')
 ), garbage as (
  select g.path as name from public.history_storage_garbage g
  union select o.name from storage.objects o where o.bucket_id='facebook-watcher-images' and o.created_at<now()-interval '14 days'
 )
 select o.name from garbage o where not exists(select 1 from refs r where r.path=o.name)
 order by o.name limit greatest(1,least(p_limit,500))
$$;
revoke all on function public.history_storage_garbage_candidates(integer) from public,anon,authenticated;
grant execute on function public.history_storage_garbage_candidates(integer) to service_role;

-- Existing Manager buttons use the same physical cleanup, retaining their RPC contracts.
create or replace function public.facebook_watcher_cleanup_saved_before(p_before timestamptz,p_apply boolean default false,p_expected text default null)
returns jsonb language sql security definer set search_path=pg_catalog,public as $$
 select public.cleanup_listing_history(p_before,'facebook',null,null,p_apply,p_expected)
$$;
create or replace function public.get_facebook_watcher_history_summary()
returns table(pure_facebook_listing_ids uuid[],preserved_listing_ids uuid[],removed_association_listing_ids uuid[])
language plpgsql security definer set search_path=pg_catalog,public as $$
declare plan jsonb;
begin
 plan:=public.cleanup_listing_history(now(),'facebook');
 return query select array(select jsonb_array_elements_text(plan->'listingIds')::uuid),array(select jsonb_array_elements_text(plan->'protectedIds')::uuid),'{}'::uuid[];
end $$;
create or replace function public.clear_facebook_watcher_history_atomic()
returns table(pure_facebook_listing_ids uuid[],preserved_listing_ids uuid[],removed_association_listing_ids uuid[])
language plpgsql security definer set search_path=pg_catalog,public as $$
declare plan jsonb; cutoff timestamptz:=now();
begin
 plan:=public.cleanup_listing_history(cutoff,'facebook');
 plan:=public.cleanup_listing_history(cutoff,'facebook',null,null,true,plan->>'token');
 return query select array(select jsonb_array_elements_text(plan->'listingIds')::uuid),array(select jsonb_array_elements_text(plan->'protectedIds')::uuid),'{}'::uuid[];
end $$;
revoke all on function public.facebook_watcher_cleanup_saved_before(timestamptz,boolean,text),public.get_facebook_watcher_history_summary(),public.clear_facebook_watcher_history_atomic() from public,anon,authenticated;
grant execute on function public.facebook_watcher_cleanup_saved_before(timestamptz,boolean,text),public.get_facebook_watcher_history_summary(),public.clear_facebook_watcher_history_atomic() to service_role;
notify pgrst, 'reload schema';
commit;
