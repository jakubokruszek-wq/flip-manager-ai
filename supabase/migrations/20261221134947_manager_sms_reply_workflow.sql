begin;
alter table public.manager_sms_threads add column stage text not null default 'new' check(stage in ('new','waiting','negotiating','viewing','closed'));
alter table public.manager_sms_messages add column read_at timestamptz;
create index manager_sms_unread_idx on public.manager_sms_messages(owner_id,thread_id) where direction='in' and read_at is null and hidden_at is null;
create table public.manager_sms_push_subscriptions (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 endpoint text not null unique, p256dh text not null, auth text not null, enabled boolean not null default true,
 created_at timestamptz not null default now(), unique(owner_id,id)
);
create index manager_sms_push_owner_idx on public.manager_sms_push_subscriptions(owner_id);
create table public.manager_sms_push_events (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 subscription_id uuid not null, message_id uuid not null references public.manager_sms_messages(id) on delete cascade,
 attempts integer not null default 0, lease_token uuid, retry_at timestamptz not null default now(), delivered_at timestamptz,
 created_at timestamptz not null default now(),
 foreign key(owner_id,subscription_id) references public.manager_sms_push_subscriptions(owner_id,id) on delete cascade,
 unique(subscription_id,message_id)
);
create index manager_sms_push_events_message_idx on public.manager_sms_push_events(message_id);
create index manager_sms_push_events_owner_idx on public.manager_sms_push_events(owner_id);
create index manager_sms_push_pending_idx on public.manager_sms_push_events(retry_at) where delivered_at is null and attempts<3;
alter table public.manager_sms_push_subscriptions enable row level security;
alter table public.manager_sms_push_events enable row level security;
revoke all on public.manager_sms_push_subscriptions,public.manager_sms_push_events from public,anon,authenticated;
grant select,insert,update,delete on public.manager_sms_push_subscriptions,public.manager_sms_push_events to service_role;
create function public.manager_sms_message_activity() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if TG_OP='INSERT' and new.direction='in' then
  update public.manager_sms_threads set stage='negotiating' where owner_id=new.owner_id and id=new.thread_id and stage in ('new','waiting');
  insert into public.manager_sms_push_events(owner_id,subscription_id,message_id)
  select new.owner_id,s.id,new.id from public.manager_sms_push_subscriptions s where s.owner_id=new.owner_id and s.enabled
  on conflict do nothing;
 elsif new.direction='out' and new.status in ('queued','sent','delivered') and (TG_OP='INSERT' or old.status in ('prepared','submitting','unknown')) then
  update public.manager_sms_threads set stage='waiting' where owner_id=new.owner_id and id=new.thread_id and stage in ('new','negotiating');
 end if;
 return new;
end $$;
revoke all on function public.manager_sms_message_activity() from public,anon,authenticated;
grant execute on function public.manager_sms_message_activity() to service_role;
create trigger manager_sms_activity after insert or update of status on public.manager_sms_messages for each row execute function public.manager_sms_message_activity();
create function public.manager_sms_save_push(p_owner uuid,p_endpoint text,p_p256dh text,p_auth text) returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(p_endpoint,782));
 if exists(select 1 from public.manager_sms_push_subscriptions where endpoint=p_endpoint and owner_id<>p_owner) then raise exception 'SMS_PUSH_OWNER_MISMATCH'; end if;
 insert into public.manager_sms_push_subscriptions(owner_id,endpoint,p256dh,auth) values(p_owner,p_endpoint,p_p256dh,p_auth)
 on conflict(endpoint) do update set p256dh=excluded.p256dh,auth=excluded.auth,created_at=case when public.manager_sms_push_subscriptions.enabled then public.manager_sms_push_subscriptions.created_at else now() end,enabled=true;
 return true;
end $$;
create function public.manager_sms_claim_push() returns table(event_id uuid,token uuid,owner_id uuid,thread_id uuid,message_id uuid,endpoint text,p256dh text,auth text)
language plpgsql security invoker set search_path='' as $$
declare chosen uuid; lease uuid:=gen_random_uuid();
begin
 delete from public.manager_sms_push_events where created_at<now()-interval '14 days';
 select e.id into chosen from public.manager_sms_push_events e
 join public.manager_sms_push_subscriptions s on s.id=e.subscription_id and s.owner_id=e.owner_id
 join public.manager_sms_messages m on m.id=e.message_id and m.owner_id=e.owner_id
 join public.manager_sms_threads t on t.id=m.thread_id and t.owner_id=m.owner_id
 where e.delivered_at is null and e.attempts<3 and e.retry_at<=now() and e.created_at>now()-interval '1 day'
 and s.enabled and e.created_at>=s.created_at and m.hidden_at is null and m.read_at is null and t.deleted_at is null
 order by e.retry_at for update of e skip locked limit 1;
 if chosen is null then return; end if;
 update public.manager_sms_push_events e set attempts=e.attempts+1,lease_token=lease,retry_at=now()+interval '2 minutes' where e.id=chosen;
 return query select e.id,lease,e.owner_id,m.thread_id,m.id,s.endpoint,s.p256dh,s.auth from public.manager_sms_push_events e
 join public.manager_sms_push_subscriptions s on s.id=e.subscription_id
 join public.manager_sms_messages m on m.id=e.message_id where e.id=chosen;
end $$;
create function public.manager_sms_finish_push(p_event uuid,p_token uuid,p_success boolean,p_expired boolean default false) returns boolean
language plpgsql security invoker set search_path='' as $$
declare target uuid;
begin
 update public.manager_sms_push_events set delivered_at=case when p_success then now() else null end,lease_token=null where id=p_event and lease_token=p_token returning subscription_id into target;
 if target is null then return false; end if;
 if p_expired then update public.manager_sms_push_subscriptions set enabled=false where id=target; end if;
 return true;
end $$;
create function public.manager_sms_mark_read(p_owner uuid,p_thread uuid,p_messages uuid[]) returns void language sql security invoker set search_path='' as $$
 update public.manager_sms_messages set read_at=now() where owner_id=p_owner and thread_id=p_thread and id=any(p_messages) and direction='in' and read_at is null and hidden_at is null;
$$;
revoke all on function public.manager_sms_save_push(uuid,text,text,text),public.manager_sms_claim_push(),public.manager_sms_finish_push(uuid,uuid,boolean,boolean),public.manager_sms_mark_read(uuid,uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.manager_sms_save_push(uuid,text,text,text),public.manager_sms_claim_push(),public.manager_sms_finish_push(uuid,uuid,boolean,boolean),public.manager_sms_mark_read(uuid,uuid,uuid[]) to service_role;
commit;
