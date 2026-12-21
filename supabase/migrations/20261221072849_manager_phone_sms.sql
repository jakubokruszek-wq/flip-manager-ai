begin;
create table public.manager_sms_connections (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null unique references auth.users(id) on delete cascade,
 credential_ref uuid not null, device_id text not null check(length(device_id) between 1 and 64), device_name text not null,
 sim_number smallint not null check(sim_number between 1 and 3), enabled boolean not null default false,
 created_at timestamptz not null default now()
);
create table public.manager_sms_threads (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 listing_id uuid references public.listings(id) on delete set null, title text not null check(length(title) between 1 and 200),
 phone text not null check(phone ~ '^\+[1-9][0-9]{7,14}$'), created_at timestamptz not null default now(),
 unique(owner_id,phone), unique(owner_id,id)
);
create index manager_sms_threads_listing_idx on public.manager_sms_threads(listing_id);
create table public.manager_sms_messages (
 id uuid primary key, owner_id uuid not null references auth.users(id) on delete cascade, thread_id uuid not null,
 connection_id uuid references public.manager_sms_connections(id) on delete set null,
 direction text not null check(direction in ('in','out')), body text not null check(length(body) between 1 and 1000),
 status text not null check(status in ('prepared','submitting','queued','sent','delivered','failed','unknown','received')),
 event_id text, created_at timestamptz not null default now(),
 foreign key(owner_id,thread_id) references public.manager_sms_threads(owner_id,id) on delete cascade,
 unique(owner_id,event_id)
);
create index manager_sms_messages_thread_idx on public.manager_sms_messages(owner_id,thread_id,created_at);
create index manager_sms_messages_connection_idx on public.manager_sms_messages(connection_id);
alter table public.manager_sms_connections enable row level security;
alter table public.manager_sms_threads enable row level security;
alter table public.manager_sms_messages enable row level security;
revoke all on public.manager_sms_connections,public.manager_sms_threads,public.manager_sms_messages from anon,authenticated;
grant select,insert,update,delete on public.manager_sms_connections,public.manager_sms_threads,public.manager_sms_messages to service_role;

create function public.manager_sms_connect(p_owner uuid,p_id uuid,p_credentials jsonb,p_device text,p_name text,p_sim integer)
returns void language plpgsql security invoker set search_path='' as $$
declare secret_id uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,781));
 if exists(select 1 from public.manager_sms_connections where owner_id=p_owner) then raise exception 'SMS_ALREADY_CONNECTED'; end if;
 secret_id:=vault.create_secret(p_credentials::text,'manager_sms_'||p_id::text,'Manager SMS gateway credentials');
 insert into public.manager_sms_connections(id,owner_id,credential_ref,device_id,device_name,sim_number)
 values(p_id,p_owner,secret_id,p_device,p_name,p_sim);
end $$;
create function public.manager_sms_credentials(p_owner uuid,p_connection uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select v.decrypted_secret::jsonb from public.manager_sms_connections c join vault.decrypted_secrets v on v.id=c.credential_ref
 where c.owner_id=p_owner and c.id=p_connection;
$$;
create function public.manager_sms_disconnect(p_owner uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare secret_id uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,781));
 select credential_ref into secret_id from public.manager_sms_connections where owner_id=p_owner for update;
 delete from public.manager_sms_connections where owner_id=p_owner;
 if secret_id is not null then delete from vault.secrets where id=secret_id; end if;
end $$;
create function public.manager_sms_prepare(p_owner uuid,p_thread uuid,p_id uuid,p_body text)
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
 if not exists(select 1 from public.manager_sms_threads where owner_id=p_owner and id=p_thread) then raise exception 'SMS_THREAD_NOT_FOUND'; end if;
 if exists(select 1 from public.manager_sms_messages where owner_id=p_owner and thread_id=p_thread and direction='out' and status in ('prepared','submitting','unknown','queued')) then raise exception 'SMS_WAIT_FOR_STATUS'; end if;
 if (select count(*) from public.manager_sms_messages where owner_id=p_owner and direction='out' and created_at >= date_trunc('day',now() at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw')>=20 then raise exception 'SMS_DAILY_LIMIT'; end if;
 if exists(select 1 from public.manager_sms_messages where owner_id=p_owner and thread_id=p_thread and direction='out' and created_at>now()-interval '30 seconds') then raise exception 'SMS_COOLDOWN'; end if;
 insert into public.manager_sms_messages(id,owner_id,thread_id,connection_id,direction,body,status)
 values(p_id,p_owner,p_thread,conn,'out',p_body,'prepared') returning * into result;
 return result;
end $$;
create function public.manager_sms_receive(p_owner uuid,p_connection uuid,p_event text,p_phone text,p_body text,p_received timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
declare thread uuid;
begin
 select t.id into thread from public.manager_sms_threads t
 where t.owner_id=p_owner and t.phone=p_phone and exists(select 1 from public.manager_sms_connections c where c.id=p_connection and c.owner_id=p_owner and c.enabled and p_received>=c.created_at-interval '5 minutes') and exists(
 select 1 from public.manager_sms_messages m where m.owner_id=p_owner and m.thread_id=t.id and m.connection_id=p_connection
 and m.direction='out' and m.status in ('queued','sent','delivered','unknown','submitting'));
 if thread is null then return false; end if;
 insert into public.manager_sms_messages(id,owner_id,thread_id,connection_id,direction,body,status,event_id,created_at)
 values(gen_random_uuid(),p_owner,thread,p_connection,'in',p_body,'received',p_event,p_received) on conflict(owner_id,event_id) do nothing;
 return true;
end $$;
revoke all on function public.manager_sms_connect(uuid,uuid,jsonb,text,text,integer),public.manager_sms_credentials(uuid,uuid),public.manager_sms_disconnect(uuid),public.manager_sms_prepare(uuid,uuid,uuid,text),public.manager_sms_receive(uuid,uuid,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.manager_sms_connect(uuid,uuid,jsonb,text,text,integer),public.manager_sms_credentials(uuid,uuid),public.manager_sms_disconnect(uuid),public.manager_sms_prepare(uuid,uuid,uuid,text),public.manager_sms_receive(uuid,uuid,text,text,text,timestamptz) to service_role;
commit;
