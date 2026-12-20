create table public.finder_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (length(endpoint) between 20 and 4096),
  p256dh text not null, auth text not null,
  enabled boolean not null default true,
  filter_ids uuid[] not null check (cardinality(filter_ids) between 1 and 5),
  daily_limit integer not null default 3 check (daily_limit between 1 and 10),
  price_drops boolean not null default true,
  drop_percent numeric not null default 5 check (drop_percent between 1 and 50),
  filter_cursor integer not null default 0 check (filter_cursor >= 0),
  last_checked_at timestamptz, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index finder_push_subscriptions_due on public.finder_push_subscriptions(last_checked_at nulls first) where enabled;
alter table public.finder_push_subscriptions enable row level security;
revoke all on public.finder_push_subscriptions from public, anon, authenticated;
grant select on public.finder_push_subscriptions to authenticated;
grant select,insert,update,delete on public.finder_push_subscriptions to service_role;
create policy finder_push_subscription_owner on public.finder_push_subscriptions for select to authenticated
  using (user_id=(select auth.uid()) and (select auth.jwt()->'app_metadata'->>'role')='operator');

create table public.finder_top_push_events (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.finder_push_subscriptions(id) on delete cascade,
  aliases text[] not null check(cardinality(aliases) between 1 and 100),
  price numeric not null check(price>0),
  kind text not null check(kind in ('new','drop')),
  state text not null default 'pending' check(state in ('pending','sent','failed')),
  lease_token uuid, lease_until timestamptz, retry_at timestamptz,
  attempts integer not null default 0, last_error_code integer,
  sent_at timestamptz, created_at timestamptz not null default now()
);
create index finder_top_push_events_aliases on public.finder_top_push_events using gin(aliases);
create index finder_top_push_events_subscription on public.finder_top_push_events(subscription_id,sent_at desc);
alter table public.finder_top_push_events enable row level security;
revoke all on public.finder_top_push_events from public, anon, authenticated;
grant select,insert,update,delete on public.finder_top_push_events to service_role;

-- Service-only, invoker rights. The subscription row lock serializes claims
-- across filters, devices' repeated cron calls, and concurrent HTTP requests.
create function public.claim_finder_top_push(p_subscription uuid,p_aliases text[],p_price numeric)
returns table(event_id uuid,lease_token uuid,kind text)
language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  s public.finder_push_subscriptions%rowtype;
  prior public.finder_top_push_events%rowtype;
  pending public.finder_top_push_events%rowtype;
  v_aliases text[]; v_id uuid; v_token uuid; v_kind text; v_count integer;
begin
  if p_price is null or p_price<=0 or p_price::text in ('NaN','Infinity','-Infinity')
    or p_aliases is null or cardinality(p_aliases) not between 1 and 100
    or exists(select 1 from unnest(p_aliases) a where a is null or a !~ '^(listing|group):[A-Za-z0-9:_-]{1,140}$') then
    raise exception 'INVALID_FINDER_PUSH_CLAIM';
  end if;
  select * into s from public.finder_push_subscriptions where id=p_subscription and enabled for update;
  if not found then return; end if;
  select count(*) into v_count from public.finder_top_push_events e where e.subscription_id=s.id and
    ((e.state='sent' and (e.sent_at at time zone 'Europe/Warsaw')::date=(now() at time zone 'Europe/Warsaw')::date)
      or (e.state='pending' and e.lease_until>now()));
  if v_count>=s.daily_limit then return query select null::uuid,null::uuid,'limit'::text; return; end if;
  select array_agg(distinct a order by a) into v_aliases from unnest(p_aliases) a;
  select * into prior from public.finder_top_push_events e
    where e.subscription_id=s.id and e.state='sent' and e.aliases && v_aliases order by e.sent_at desc limit 1;
  if found then
    v_aliases:=array(select distinct a from unnest(prior.aliases||v_aliases) a order by a limit 100);
    update public.finder_top_push_events e set aliases=array(select distinct a from unnest(e.aliases||v_aliases) a order by a limit 100)
      where e.id=prior.id;
    if not s.price_drops or p_price>prior.price*(1-s.drop_percent/100) then return; end if;
    v_kind:='drop';
  else v_kind:='new'; end if;
  select * into pending from public.finder_top_push_events e
    where e.subscription_id=s.id and e.state='pending' and e.aliases && v_aliases order by e.created_at limit 1;
  if found and (pending.lease_until>now() or pending.retry_at>now()) then return; end if;
  v_token:=gen_random_uuid();
  if pending.id is not null then
    v_id:=pending.id;
    update public.finder_top_push_events e set lease_token=v_token,lease_until=now()+interval '90 seconds',retry_at=null,
      price=p_price,kind=v_kind,attempts=least(e.attempts+1,20),
      aliases=array(select distinct a from unnest(e.aliases||v_aliases) a order by a limit 100)
      where e.id=v_id;
    if not found then return; end if;
  else
    insert into public.finder_top_push_events(subscription_id,aliases,price,kind,lease_token,lease_until,attempts)
      values(s.id,v_aliases,p_price,v_kind,v_token,now()+interval '90 seconds',1) returning id into v_id;
  end if;
  return query select v_id,v_token,v_kind;
end $$;

create function public.finish_finder_top_push(p_event uuid,p_token uuid,p_success boolean,p_error_code integer default null)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare e public.finder_top_push_events%rowtype; v_subscription uuid;
begin
  select subscription_id into v_subscription from public.finder_top_push_events where id=p_event;
  perform 1 from public.finder_push_subscriptions where id=v_subscription for update;
  select * into e from public.finder_top_push_events where id=p_event and state='pending' and lease_token=p_token and lease_until>now() for update;
  if not found then return false; end if;
  if p_success then
    update public.finder_top_push_events set state='sent',sent_at=now(),lease_token=null,lease_until=null,retry_at=null,last_error_code=null where id=e.id;
  else
    update public.finder_top_push_events set state=case when p_error_code in (404,410) then 'failed' else 'pending' end,
      lease_token=null,lease_until=null,last_error_code=coalesce(p_error_code,0),
      retry_at=now()+make_interval(secs=>least(3600,60*power(2,least(e.attempts,6))::integer)) where id=e.id;
    if p_error_code in (404,410) then update public.finder_push_subscriptions set enabled=false,updated_at=now() where id=e.subscription_id; end if;
  end if;
  return true;
end $$;
revoke all on function public.claim_finder_top_push(uuid,text[],numeric) from public,anon,authenticated;
revoke all on function public.finish_finder_top_push(uuid,uuid,boolean,integer) from public,anon,authenticated;
grant execute on function public.claim_finder_top_push(uuid,text[],numeric) to service_role;
grant execute on function public.finish_finder_top_push(uuid,uuid,boolean,integer) to service_role;

create function public.save_finder_push_subscription(p_user uuid,p_endpoint text,p_p256dh text,p_auth text,
  p_filters uuid[],p_limit integer,p_drops boolean,p_percent numeric)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid;
begin
  if cardinality(p_filters) not between 1 and 5 or
    (select count(*) from public.search_filters f where f.id=any(p_filters) and f.is_active)<>cardinality(p_filters) then
    raise exception 'FINDER_PUSH_FILTERS_INVALID';
  end if;
  insert into public.finder_push_subscriptions as s(user_id,endpoint,p256dh,auth,filter_ids,daily_limit,price_drops,drop_percent)
    values(p_user,p_endpoint,p_p256dh,p_auth,p_filters,p_limit,p_drops,p_percent)
    on conflict(endpoint) do update set p256dh=excluded.p256dh,auth=excluded.auth,enabled=true,
      filter_ids=excluded.filter_ids,daily_limit=excluded.daily_limit,price_drops=excluded.price_drops,
      drop_percent=excluded.drop_percent,filter_cursor=case when s.filter_ids=excluded.filter_ids then s.filter_cursor else 0 end,updated_at=now()
      where s.user_id=excluded.user_id returning id into v_id;
  if v_id is null then raise exception 'FINDER_PUSH_OWNER_MISMATCH'; end if;
  -- The browser proves possession of this exact legacy subscription. Other
  -- devices/operators are untouched; this device switches from broad to TOP.
  update public.push_subscriptions set enabled=false where endpoint=p_endpoint and p256dh=p_p256dh and auth=p_auth;
  return v_id;
end $$;
revoke all on function public.save_finder_push_subscription(uuid,text,text,text,uuid[],integer,boolean,numeric) from public,anon,authenticated;
grant execute on function public.save_finder_push_subscription(uuid,text,text,text,uuid[],integer,boolean,numeric) to service_role;
