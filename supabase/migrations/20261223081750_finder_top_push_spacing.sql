begin;
alter table public.finder_push_subscriptions add column next_check_at timestamptz not null default now();
alter table public.finder_push_subscriptions add column last_push_attempt_at timestamptz;
create index finder_push_due_idx on public.finder_push_subscriptions(next_check_at) where enabled;
update public.finder_push_subscriptions s set last_push_attempt_at=(select max(e.sent_at) from public.finder_top_push_events e where e.subscription_id=s.id);
create or replace function public.claim_finder_top_push(p_subscription uuid,p_aliases text[],p_price numeric)
returns table(event_id uuid,lease_token uuid,kind text)
language plpgsql security invoker set search_path='' as $$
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
  -- The subscription lock serializes independent offers and overlapping workers.
  -- Check successful delivery as well as attempts: slow/uncertain transports
  -- must not allow the next notification into the same short burst.
  if greatest(s.last_push_attempt_at,(select max(e.sent_at) from public.finder_top_push_events e where e.subscription_id=s.id)) > now()-interval '2 minutes' then
    return query select null::uuid,null::uuid,'spacing'::text; return;
  end if;
  update public.finder_push_subscriptions set last_push_attempt_at=now() where id=s.id;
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

revoke all on function public.claim_finder_top_push(uuid,text[],numeric) from public,anon,authenticated;
grant execute on function public.claim_finder_top_push(uuid,text[],numeric) to service_role;
commit;
