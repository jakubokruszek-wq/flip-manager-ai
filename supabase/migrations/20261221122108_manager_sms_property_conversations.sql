begin;
alter table public.manager_sms_threads add column deleted_at timestamptz;
alter table public.manager_sms_threads alter column phone drop not null;
alter table public.manager_sms_threads add constraint manager_sms_thread_phone_lifecycle check((deleted_at is null and phone is not null) or (deleted_at is not null and phone is null));
alter table public.manager_sms_threads drop constraint manager_sms_threads_owner_id_phone_key;
alter table public.manager_sms_threads add column is_inbox boolean not null default false;
create unique index manager_sms_inbox_phone_idx on public.manager_sms_threads(owner_id,phone) where deleted_at is null and is_inbox;
create unique index manager_sms_topic_identity_idx on public.manager_sms_threads(owner_id,phone,lower(title),coalesce(listing_id,'00000000-0000-0000-0000-000000000000'::uuid)) where deleted_at is null and not is_inbox;
create index manager_sms_active_threads_idx on public.manager_sms_threads(owner_id,created_at desc) where deleted_at is null;
create function public.manager_sms_delete_thread(p_owner uuid,p_thread uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare found_thread uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,781));
 select id into found_thread from public.manager_sms_threads where owner_id=p_owner and id=p_thread and deleted_at is null for update;
 if found_thread is null then return false; end if;
 if exists(select 1 from public.manager_sms_messages where owner_id=p_owner and thread_id=p_thread and direction='out' and status in ('prepared','submitting','queued','unknown')) then raise exception 'SMS_THREAD_PENDING'; end if;
 update public.manager_sms_messages set body='[Usunięto]',hidden_at=coalesce(hidden_at,now()) where owner_id=p_owner and thread_id=p_thread;
 update public.manager_sms_threads set phone=null,title='[Usunięto]',listing_id=null,deleted_at=now() where owner_id=p_owner and id=p_thread;
 return true;
end $$;
revoke all on function public.manager_sms_delete_thread(uuid,uuid) from public,anon,authenticated;
grant execute on function public.manager_sms_delete_thread(uuid,uuid) to service_role;
create or replace function public.manager_sms_prepare(p_owner uuid,p_thread uuid,p_id uuid,p_body text)
returns public.manager_sms_messages language plpgsql security invoker set search_path='' as $$
declare result public.manager_sms_messages; conn uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,781));
 select * into result from public.manager_sms_messages where id=p_id and owner_id=p_owner;
 if found then
  if result.thread_id<>p_thread or result.body<>p_body then raise exception 'SMS_COMMAND_CONFLICT'; end if;
  return result;
 end if;
 select id into conn from public.manager_sms_connections where owner_id=p_owner and enabled for share;
 if conn is null then raise exception 'SMS_PHONE_NOT_CONNECTED'; end if;
 if not exists(select 1 from public.manager_sms_threads where owner_id=p_owner and id=p_thread and deleted_at is null and not is_inbox) then raise exception 'SMS_THREAD_NOT_FOUND'; end if;
 if exists(select 1 from public.manager_sms_messages where owner_id=p_owner and thread_id=p_thread and direction='out' and status in ('prepared','submitting','unknown','queued')) then raise exception 'SMS_WAIT_FOR_STATUS'; end if;
 if (select count(*) from public.manager_sms_messages where owner_id=p_owner and direction='out' and created_at >= date_trunc('day',now() at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw')>=20 then raise exception 'SMS_DAILY_LIMIT'; end if;
 if exists(select 1 from public.manager_sms_messages where owner_id=p_owner and thread_id=p_thread and direction='out' and created_at>now()-interval '30 seconds') then raise exception 'SMS_COOLDOWN'; end if;
 insert into public.manager_sms_messages(id,owner_id,thread_id,connection_id,direction,body,status)
 values(p_id,p_owner,p_thread,conn,'out',p_body,'prepared') returning * into result;
 return result;
end $$;

create function public.manager_sms_start_thread(p_owner uuid,p_phone text,p_title text,p_listing uuid default null)
returns uuid language plpgsql security invoker set search_path='' as $$
declare target uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,781));
 if p_title is null or length(btrim(p_title))<1 or length(p_title)>200 then raise exception 'SMS_TOPIC_REQUIRED'; end if;
 select id into target from public.manager_sms_threads where owner_id=p_owner and phone=p_phone and deleted_at is null and not is_inbox and lower(title)=lower(btrim(p_title)) and listing_id is not distinct from p_listing;
 if target is not null then return target; end if;
 insert into public.manager_sms_threads(owner_id,phone,title,listing_id) values(p_owner,p_phone,btrim(p_title),p_listing) returning id into target;
 return target;
end $$;
create or replace function public.manager_sms_receive(p_owner uuid,p_connection uuid,p_event text,p_phone text,p_body text,p_received timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
declare target uuid; matches integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,781));
 if not exists(select 1 from public.manager_sms_connections where id=p_connection and owner_id=p_owner and enabled and p_received>=created_at-interval '5 minutes') then return false; end if;
 select count(*),min(t.id::text)::uuid into matches,target from public.manager_sms_threads t where t.owner_id=p_owner and t.phone=p_phone and t.deleted_at is null and not t.is_inbox and exists(select 1 from public.manager_sms_messages m where m.owner_id=p_owner and m.thread_id=t.id and m.connection_id=p_connection and m.direction='out' and m.status in ('queued','sent','delivered','unknown','submitting'));
 if matches=0 then return false; end if;
 if matches>1 then
  select id into target from public.manager_sms_threads where owner_id=p_owner and phone=p_phone and deleted_at is null and is_inbox;
  if target is null then insert into public.manager_sms_threads(owner_id,phone,title,is_inbox) values(p_owner,p_phone,'Odpowiedzi — wybierz mieszkanie',true) returning id into target; end if;
 end if;
 insert into public.manager_sms_messages(id,owner_id,thread_id,connection_id,direction,body,status,event_id,created_at)
 values(gen_random_uuid(),p_owner,target,p_connection,'in',p_body,'received',p_event,p_received) on conflict(owner_id,event_id) do nothing;
 return true;
end $$;
create function public.manager_sms_assign_reply(p_owner uuid,p_message uuid,p_target uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare sender_phone text; target_phone text;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,781));
 select t.phone into sender_phone from public.manager_sms_messages m join public.manager_sms_threads t on t.id=m.thread_id and t.owner_id=m.owner_id where m.id=p_message and m.owner_id=p_owner and m.direction='in' and m.hidden_at is null and t.deleted_at is null;
 select phone into target_phone from public.manager_sms_threads where id=p_target and owner_id=p_owner and deleted_at is null and not is_inbox;
 if sender_phone is null or target_phone is null or sender_phone<>target_phone then return false; end if;
 update public.manager_sms_messages set thread_id=p_target where id=p_message and owner_id=p_owner;
 return true;
end $$;
revoke all on function public.manager_sms_start_thread(uuid,text,text,uuid),public.manager_sms_assign_reply(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.manager_sms_start_thread(uuid,text,text,uuid),public.manager_sms_assign_reply(uuid,uuid,uuid) to service_role;
commit;
