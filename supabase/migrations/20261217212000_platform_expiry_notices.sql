-- Telling the platform owner a trial or a paid period is about to end.
--
-- Nothing warned him before: a cafe simply stopped on the morning its period ran
-- out, and the first he heard of it was the cafe calling. The database cannot
-- send Telegram itself (the bot token lives only in the Worker), so it queues one
-- notice per subscription period and the Worker's existing five-minute schedule
-- sends whatever is still pending. The unique key on (tenant, period_end, kind)
-- makes it one notice per period no matter how often the queue is asked.

begin;

create table if not exists public.platform_expiry_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscription_id uuid,
  period_end timestamptz not null,
  kind text not null,
  days_left integer not null default 1,
  notified_at timestamptz,
  message_id bigint,
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  constraint platform_expiry_notices_kind_check check (kind in ('trial_ending', 'subscription_ending')),
  constraint platform_expiry_notices_once unique (tenant_id, period_end, kind)
);

comment on table public.platform_expiry_notices is
  'One row per subscription period the platform owner should be warned about before it ends. Written by private.queue_platform_expiry_notices, sent by the Worker and marked here.';

alter table public.platform_expiry_notices enable row level security;
revoke all on public.platform_expiry_notices from anon, authenticated;

create index if not exists platform_expiry_notices_pending_idx
  on public.platform_expiry_notices (created_at)
  where notified_at is null;

-- Queues a notice for every cafe whose trial or paid period ends within the next
-- day and that has not been warned about this period yet. Archived cafes are
-- skipped: nobody needs a renewal reminder for a cafe that was put away.
create or replace function private.queue_platform_expiry_notices()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_inserted integer := 0;
begin
  with latest as (
    select distinct on (s.tenant_id)
      s.tenant_id, s.id as subscription_id, s.status, s.current_period_end, s.trial_ends_at
    from public.subscriptions s
    order by s.tenant_id, s.created_at desc
  ),
  due as (
    select
      l.tenant_id,
      l.subscription_id,
      case when l.status = 'trialing'::public.subscription_status then l.trial_ends_at else l.current_period_end end as period_end,
      case when l.status = 'trialing'::public.subscription_status then 'trial_ending' else 'subscription_ending' end as kind
    from latest l
    join public.tenants t on t.id = l.tenant_id
    where coalesce(t.is_archived, false) = false
      and l.status in ('trialing'::public.subscription_status, 'active'::public.subscription_status)
      and case when l.status = 'trialing'::public.subscription_status then l.trial_ends_at else l.current_period_end end
          between now() and now() + interval '1 day'
  )
  insert into public.platform_expiry_notices (tenant_id, subscription_id, period_end, kind, days_left)
  select d.tenant_id, d.subscription_id, d.period_end, d.kind,
         greatest(0, ceil(extract(epoch from (d.period_end - now())) / 86400))::integer
  from due d
  on conflict (tenant_id, period_end, kind) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$function$;

revoke all on function private.queue_platform_expiry_notices() from public, anon, authenticated;

create or replace function public.telegram_pending_expiry_notices(_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_out jsonb;
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  perform private.queue_platform_expiry_notices();

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id,
    'tenant_id', n.tenant_id,
    'tenant_name', t.name,
    'tenant_phone', t.phone,
    'kind', n.kind,
    'plan_name', (select p.name_ar from public.subscriptions s
                  left join public.subscription_plans p on p.id = s.plan_id
                  where s.id = n.subscription_id),
    'period_end', n.period_end,
    'days_left', n.days_left,
    'attempts', n.attempts
  ) order by n.period_end), '[]'::jsonb)
  into v_out
  from public.platform_expiry_notices n
  join public.tenants t on t.id = n.tenant_id
  where n.notified_at is null
    and n.attempts < 5;

  return v_out;
end;
$function$;

create or replace function public.telegram_mark_expiry_notice_sent(
  _token text,
  _id uuid,
  _sent boolean,
  _message_id bigint default null,
  _error text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  update public.platform_expiry_notices
  set attempts = attempts + 1,
      last_error = _error,
      message_id = coalesce(_message_id, message_id),
      notified_at = case when coalesce(_sent, false) then now() else notified_at end
  where id = _id and notified_at is null;
end;
$function$;

revoke all on function public.telegram_pending_expiry_notices(text) from public, anon, authenticated;
revoke all on function public.telegram_mark_expiry_notice_sent(text, uuid, boolean, bigint, text) from public, anon, authenticated;

-- Cafes whose subscription or trial ends within N days, for the overview card.
create or replace function private.platform_admin_expiring_subscriptions(_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_days integer := least(greatest(coalesce(_days, 7), 1), 90);
  v_out jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;

  with latest as (
    select distinct on (s.tenant_id)
      s.tenant_id, s.status, s.current_period_end, s.trial_ends_at, p.name_ar as plan_name
    from public.subscriptions s
    left join public.subscription_plans p on p.id = s.plan_id
    order by s.tenant_id, s.created_at desc
  ),
  rows as (
    select
      l.tenant_id, t.name, t.phone, l.plan_name,
      l.status::text as subscription_status,
      case when l.status = 'trialing'::public.subscription_status then l.trial_ends_at else l.current_period_end end as ends_at,
      (l.status = 'trialing'::public.subscription_status) as is_trial
    from latest l
    join public.tenants t on t.id = l.tenant_id
    where coalesce(t.is_archived, false) = false
      and t.status not in ('suspended'::public.tenant_status, 'cancelled'::public.tenant_status)
      and l.status in ('trialing'::public.subscription_status, 'active'::public.subscription_status)
      and case when l.status = 'trialing'::public.subscription_status then l.trial_ends_at else l.current_period_end end
          <= now() + make_interval(days => v_days)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'tenant_id', r.tenant_id,
    'name', r.name,
    'phone', r.phone,
    'plan_name', r.plan_name,
    'subscription_status', r.subscription_status,
    'ends_at', r.ends_at,
    'is_trial', r.is_trial,
    'days_left', floor(extract(epoch from (r.ends_at - now())) / 86400)::integer
  ) order by r.ends_at), '[]'::jsonb)
  into v_out
  from rows r;

  return v_out;
end;
$function$;

create or replace function public.platform_admin_expiring_subscriptions(_days integer default 7)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select private.platform_admin_expiring_subscriptions(_days)
$function$;

revoke all on function public.platform_admin_expiring_subscriptions(integer) from public, anon;
grant execute on function public.platform_admin_expiring_subscriptions(integer) to authenticated;
revoke all on function private.platform_admin_expiring_subscriptions(integer) from public, anon, authenticated;

commit;
