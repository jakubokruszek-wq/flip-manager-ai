create table public.manager_calendar_events (
 id uuid primary key, owner_id uuid not null references auth.users(id) on delete cascade,
 title text not null check(length(btrim(title)) between 1 and 200), description text not null default '' check(length(description)<=2000), location text not null default '' check(length(location)<=300),
 kind text not null default 'meeting' check(kind in ('viewing','notary','call','meeting','other')),
 starts_at timestamptz not null, ends_at timestamptz not null, time_zone text not null default 'Europe/Warsaw' check(time_zone='Europe/Warsaw'),
 property_id uuid references public.properties(id) on delete set null,
 status text not null default 'active' check(status in ('active','cancelled')), version bigint not null default 1 check(version>0),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 google_event_id text, google_etag text, sync_pending boolean generated always as (version > google_synced_version) stored, google_synced_version bigint not null default 0 check(google_synced_version>=0), google_last_error text, google_conflict jsonb,
 constraint manager_calendar_duration check(ends_at>starts_at and ends_at<=starts_at+interval '7 days'),
 unique(owner_id,google_event_id)
);
create index manager_calendar_owner_time on public.manager_calendar_events(owner_id,starts_at);
create index manager_calendar_pending on public.manager_calendar_events(owner_id,updated_at) where version>google_synced_version;
create table public.manager_calendar_connections (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 calendar_id text, sync_token text, sync_page_token text, sync_page_base_token text,
 connected_at timestamptz, last_synced_at timestamptz,last_error text,
 synclease_until timestamptz, synclease_id uuid,
 google_access_token_encrypted text,google_refresh_token_encrypted text,google_expires_at timestamptz,google_account_email text,
 reauthorization_required boolean not null default false
);
create table public.manager_calendar_oauth_states (
 state_hash text primary key,owner_id uuid not null references auth.users(id) on delete cascade,
 verifier_encrypted text not null,expires_at timestamptz not null,created_at timestamptz not null default clock_timestamp()
);
create index manager_calendar_oauth_expiry on public.manager_calendar_oauth_states(expires_at);
alter table public.manager_calendar_events enable row level security;
alter table public.manager_calendar_connections enable row level security;
alter table public.manager_calendar_oauth_states enable row level security;
revoke all on public.manager_calendar_events,public.manager_calendar_connections,public.manager_calendar_oauth_states from anon,authenticated;
grant select on public.manager_calendar_events to authenticated;
grant all on public.manager_calendar_events,public.manager_calendar_connections,public.manager_calendar_oauth_states to service_role;
create policy manager_calendar_owner_read on public.manager_calendar_events for select to authenticated using ((select auth.uid())=owner_id and (select auth.jwt())->'app_metadata'->>'role'='operator');
create function public.manager_calendar_event_version() returns trigger language plpgsql set search_path='' as $$
begin
 if new.owner_id<>old.owner_id or new.id<>old.id then raise exception 'CALENDAR_IDENTITY_IMMUTABLE';end if;
 if row(new.title,new.description,new.location,new.kind,new.starts_at,new.ends_at,new.time_zone,new.property_id,new.status) is distinct from row(old.title,old.description,old.location,old.kind,old.starts_at,old.ends_at,old.time_zone,old.property_id,old.status) then
  new.version:=old.version+1;new.updated_at:=clock_timestamp();
 else new.version:=old.version;new.updated_at:=old.updated_at;end if;
 new.created_at:=old.created_at;return new;
end;$$;
revoke execute on function public.manager_calendar_event_version() from public,anon,authenticated;
create trigger manager_calendar_event_version before update on public.manager_calendar_events for each row execute function public.manager_calendar_event_version();
