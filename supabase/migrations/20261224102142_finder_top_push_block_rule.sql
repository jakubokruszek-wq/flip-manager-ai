begin;
alter table public.finder_push_subscriptions add column notification_rule text not null default 'top' check(notification_rule in ('top','block_6100'));
create function public.save_finder_push_subscription_rule(p_user uuid,p_endpoint text,p_p256dh text,p_auth text,p_filters uuid[],p_limit integer,p_drops boolean,p_percent numeric,p_rule text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare target uuid;
begin
 if p_rule is null or p_rule not in ('top','block_6100') then raise exception 'FINDER_PUSH_RULE_INVALID'; end if;
 target:=public.save_finder_push_subscription(p_user,p_endpoint,p_p256dh,p_auth,p_filters,p_limit,p_drops,p_percent);
 update public.finder_push_subscriptions set notification_rule=p_rule,next_check_at=now() where id=target and user_id=p_user;
 return target;
end $$;
revoke all on function public.save_finder_push_subscription_rule(uuid,text,text,text,uuid[],integer,boolean,numeric,text) from public,anon,authenticated;
grant execute on function public.save_finder_push_subscription_rule(uuid,text,text,text,uuid[],integer,boolean,numeric,text) to service_role;
create function public.wake_block_push_after_scan() returns trigger language plpgsql security invoker set search_path='' as $$
declare watcher boolean:=false;
begin
 -- Public/session scan writers retain their existing permissions. This wakeup
 -- is only performed by trusted server scan writers; periodic reads remain a fallback.
 if current_user not in ('service_role','postgres','supabase_admin') then return new; end if;
 if new.status not in ('completed','partial','failed') or new.finished_at is null then return new; end if;
 if TG_OP='UPDATE' and new.status is not distinct from old.status and new.finished_at is not distinct from old.finished_at then return new; end if;
 if TG_TABLE_NAME='source_scans' then watcher:=new.source='facebook'; end if;
 if TG_TABLE_NAME='facebook_scan_jobs' then
  watcher:=true;
  if new.job_type='GALLERY_HYDRATION' then return new; end if;
 end if;
 if new.scan_run_id is not null then
  if exists(select 1 from public.source_scans s where s.scan_run_id=new.scan_run_id and s.status in ('pending','running'))
    or exists(select 1 from public.facebook_scan_jobs j where j.scan_run_id=new.scan_run_id and j.status in ('queued','running') and coalesce(j.job_type,'')<>'GALLERY_HYDRATION') then return new; end if;
  if not exists(select 1 from public.source_scans s where s.scan_run_id=new.scan_run_id and s.status in ('completed','partial')) then return new; end if;
 elsif new.status='failed' then return new;
 end if;
 update public.finder_push_subscriptions set next_check_at=least(next_check_at,greatest(now(),coalesce(last_push_attempt_at,'epoch'::timestamptz)+interval '2 minutes'))
 where enabled and notification_rule='block_6100' and (watcher or new.search_filter_id=any(filter_ids));
 return new;
end $$;
revoke all on function public.wake_block_push_after_scan() from public,anon,authenticated;
grant execute on function public.wake_block_push_after_scan() to service_role;
create trigger finder_block_scan_wakeup after insert or update of status,finished_at on public.source_scans for each row execute function public.wake_block_push_after_scan();
create trigger watcher_block_scan_wakeup after insert or update of status,finished_at on public.facebook_scan_jobs for each row execute function public.wake_block_push_after_scan();
commit;
