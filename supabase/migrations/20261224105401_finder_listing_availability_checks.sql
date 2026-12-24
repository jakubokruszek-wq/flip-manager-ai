begin;
alter table public.listings
  add column if not exists availability_miss_count integer not null default 0,
  add column if not exists availability_last_checked_at timestamptz,
  add column if not exists availability_next_check_at timestamptz,
  add column if not exists availability_last_result text,
  add column if not exists availability_last_http_status integer;
create index if not exists listings_availability_revalidation_idx
  on public.listings (status, availability_next_check_at nulls first, last_seen_at)
  where status = 'active';
create or replace function public.record_listing_availability(p_listing uuid,p_result text,p_http_status integer,p_checked_at timestamptz)
returns boolean language plpgsql security invoker set search_path = public as $$
declare current_row public.listings%rowtype;
begin
  if p_result is null or p_result not in ('available','explicit_removed','ambiguous_missing','temporary_failure') or p_checked_at is null or p_checked_at>now()+interval '1 minute' then
    raise exception 'INVALID_AVAILABILITY_RESULT' using errcode='22023';
  end if;
  select * into current_row from public.listings where id=p_listing for update;
  if not found or current_row.availability_last_checked_at>=p_checked_at then return false; end if;
  update public.listings set
    availability_last_result=p_result,availability_last_checked_at=p_checked_at,
    availability_last_http_status=p_http_status,availability_next_check_at=p_checked_at+interval '24 hours',
    availability_miss_count=case when p_result='available' then 0 when p_result in ('explicit_removed','ambiguous_missing') then least(availability_miss_count+1,1000000) else availability_miss_count end,
    status=case when p_result='explicit_removed' then 'removed' else status end,
    removed_at=case when p_result='explicit_removed' then coalesce(removed_at,p_checked_at) else removed_at end
  where id=p_listing;
  -- Only definite removal hides this portal copy. No history or other portal is deleted.
  if p_result='explicit_removed' then
    update public.listing_filter_matches set is_current_match=false where listing_id=p_listing and is_current_match=true;
  end if;
  return true;
end $$;
revoke all on function public.record_listing_availability(uuid,text,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.record_listing_availability(uuid,text,integer,timestamptz) to service_role;
commit;
