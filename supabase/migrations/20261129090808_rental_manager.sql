create table public.rental_properties (
 id uuid primary key,owner_id uuid not null references auth.users(id) on delete cascade,
 data jsonb not null check(jsonb_typeof(data)='object' and octet_length(data::text)<=524288),version bigint not null default 1 check(version>0),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(id,owner_id)
);
create index rental_owner on public.rental_properties(owner_id,updated_at desc);
create table public.rental_uploads (
 id uuid primary key,rental_id uuid not null,owner_id uuid not null,
 name text not null,category text not null,mime text not null,size integer not null check(size>0 and size<=12582912),sha256 text not null,path text not null unique,renovation_id uuid,
 expires_at timestamptz not null default now()+interval '30 minutes',foreign key(rental_id,owner_id) references public.rental_properties(id,owner_id) on delete cascade
);
create index rental_upload_expiry on public.rental_uploads(owner_id,expires_at);
create table public.rental_files (
 id uuid primary key,rental_id uuid not null,owner_id uuid not null,
 name text not null,category text not null,mime text not null,size integer not null check(size>0 and size<=12582912),sha256 text not null,path text not null unique,renovation_id uuid,
 created_at timestamptz not null default now(),unique(rental_id,owner_id,sha256),foreign key(rental_id,owner_id) references public.rental_properties(id,owner_id) on delete cascade
);
create index rental_file_owner on public.rental_files(owner_id,rental_id);
alter table public.rental_properties enable row level security;
alter table public.rental_uploads enable row level security;
alter table public.rental_files enable row level security;
revoke all on public.rental_properties,public.rental_uploads,public.rental_files from anon,authenticated;
grant select on public.rental_properties,public.rental_files to authenticated;
grant all on public.rental_properties,public.rental_uploads,public.rental_files to service_role;
create policy rental_owner_read on public.rental_properties for select to authenticated using ((select auth.uid())=owner_id and (select auth.jwt())->'app_metadata'->>'role'='operator');
create policy rental_file_owner_read on public.rental_files for select to authenticated using ((select auth.uid())=owner_id and (select auth.jwt())->'app_metadata'->>'role'='operator');
create function public.rental_version() returns trigger language plpgsql set search_path='' as $$begin
 if new.id<>old.id or new.owner_id<>old.owner_id then raise exception 'RENTAL_IDENTITY_IMMUTABLE';end if;
 new.version:=old.version+1;new.updated_at:=clock_timestamp();new.created_at:=old.created_at;return new;end;$$;
revoke execute on function public.rental_version() from public,anon,authenticated;
create trigger rental_version before update on public.rental_properties for each row execute function public.rental_version();
