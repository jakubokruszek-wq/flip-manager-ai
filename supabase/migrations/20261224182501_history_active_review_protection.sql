-- A stale review marker must not preserve rejected or archived history forever.
-- History-only cleanup serializes worker starts with the existing table locks.
-- Only history cutoffs at least 30 days old may proceed past pending units.
-- Running workers and all active browser jobs still block cleanup; younger/manual cleanup keeps its previous guard.
CREATE OR REPLACE FUNCTION public.cleanup_listing_history(p_before timestamp with time zone, p_scope text DEFAULT 'history'::text, p_device uuid DEFAULT NULL::uuid, p_source text DEFAULT NULL::text, p_apply boolean DEFAULT false, p_expected text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare ids uuid[]; kept uuid[]; signature text; report_count bigint; batch_count bigint; import_count bigint; deleted_count bigint;
begin
 if p_before is null or p_before<='1970-01-01'::timestamptz or p_before>now() or p_scope not in('history','facebook','finder_all')
   or (p_device is not null and p_scope<>'facebook') or (p_source is not null and p_source !~ '^(profile:[0-9]{5,30}|[A-Za-z0-9_.-]{1,100})$') then raise exception 'INVALID_CLEANUP_SCOPE'; end if;
 if p_apply then
  lock table public.source_scans,public.facebook_scan_jobs,public.olx_scan_jobs,public.listings,public.listing_source_metadata,public.properties,public.deals,public.collector_imports,public.listing_filter_matches in share row exclusive mode;
 end if;
 if exists(select 1 from public.source_scans where status='running' or (status='pending' and (p_scope<>'history' or p_before>now()-interval '30 days')))
 or exists(select 1 from public.facebook_scan_jobs where status in('queued','claimed','running'))
 or exists(select 1 from public.olx_scan_jobs where status in('queued','claimed','running')) then raise exception 'ACTIVE_HISTORY_WORK'; end if;
 with candidates as (
  select l.id, (exists(select 1 from public.properties p where p.listing_id=l.id)
    or exists(select 1 from public.deals d where d.listing_id=l.id)
    or coalesce(l.manual_decision,'')='ACCEPTED'
    or exists(select 1 from public.listing_source_metadata m where m.listing_id=l.id and (m.metadata->>'workflowStatus' in('interesting','crm') or m.metadata ? 'crmPropertyId'))
    or (p_scope='history' and exists(select 1 from public.listing_filter_matches fm where fm.listing_id=l.id and (fm.is_current_match or (fm.match_reasons @> '["review"]'::jsonb and l.lifecycle_status in('ACTIVE','REVIEW') and coalesce(l.manual_decision,'')<>'REJECTED'))))
    or (p_scope='facebook' and (l.source<>'facebook' or exists(select 1 from public.listing_source_metadata m where m.listing_id=l.id and (m.source<>'facebook' or m.metadata @> '{"crossSourceMatch":true}'::jsonb))))) protected
  from public.listings l where (case when p_scope='history' then coalesce(l.first_seen_at,l.created_at) else coalesce(l.archived_at,l.created_at) end)<p_before
   and (p_scope<>'facebook' or l.source='facebook' or exists(select 1 from public.listing_source_metadata m where m.listing_id=l.id and m.source='facebook'))
   and (p_scope<>'history' or l.lifecycle_status in('ARCHIVED','STALE','REJECTED','REMOVED','DUPLICATE') or exists(select 1 from public.listing_filter_matches cleared where cleared.listing_id=l.id and cleared.match_reasons @> '["finder_cleared"]'::jsonb))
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
end $function$
