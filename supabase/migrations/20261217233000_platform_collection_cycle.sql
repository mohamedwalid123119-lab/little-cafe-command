-- The collection cycle: renewals that record the money, who owes what, a warning
-- ladder instead of a single day's notice, and a way to see a notice that failed.
--
-- Everything here is additive: new functions, one relaxed check constraint, and a
-- unique index that lets one subscription period hold more than one warning.

begin;

-- ---------------------------------------------------------------------------
-- 1) A period can be warned about more than once: 7 days, 3 days, the day before.
-- ---------------------------------------------------------------------------
alter table public.platform_expiry_notices
  drop constraint if exists platform_expiry_notices_once;

drop index if exists public.platform_expiry_notices_period_once;
create unique index platform_expiry_notices_period_once
  on public.platform_expiry_notices (tenant_id, period_end, kind, days_left);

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
      and coalesce(t.is_demo, false) = false
      and l.status in ('trialing'::public.subscription_status, 'active'::public.subscription_status)
      and case when l.status = 'trialing'::public.subscription_status then l.trial_ends_at else l.current_period_end end
          between now() and now() + interval '8 days'
  ),
  ladder as (
    select d.*,
           greatest(0, ceil(extract(epoch from (d.period_end - now())) / 86400))::integer as days_left
    from due d
  )
  insert into public.platform_expiry_notices (tenant_id, subscription_id, period_end, kind, days_left)
  select l.tenant_id, l.subscription_id, l.period_end, l.kind, l.days_left
  from ladder l
  where l.days_left in (7, 3, 1)
  on conflict (tenant_id, period_end, kind, days_left) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$function$;

revoke all on function private.queue_platform_expiry_notices() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) Renewal that records what was collected, in the same step as the period.
-- ---------------------------------------------------------------------------
create or replace function private.platform_admin_renew_subscription(
  _tenant_id uuid,
  _plan_id uuid,
  _period_start timestamptz,
  _period_end timestamptz,
  _custom_price_egp numeric,
  _amount_paid_egp numeric,
  _payment_method text,
  _reference text,
  _paid_at timestamptz,
  _reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_tenant public.tenants%rowtype;
  v_plan public.subscription_plans%rowtype;
  v_sub_id uuid;
  v_billing_id uuid;
  v_number text;
  v_method text := nullif(trim(coalesce(_payment_method, '')), '');
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;

  select * into v_tenant from public.tenants where id = _tenant_id;
  if not found then raise exception 'الكافيه غير موجود'; end if;
  if coalesce(v_tenant.is_archived, false) then raise exception 'الكافيه مؤرشف. استعده الأول.'; end if;

  select * into v_plan from public.subscription_plans where id = _plan_id;
  if not found then raise exception 'اختر باقة صالحة'; end if;

  if _period_end is null or _period_start is null or _period_end <= _period_start then
    raise exception 'تاريخ نهاية الفترة يجب أن يكون بعد بدايتها';
  end if;
  if coalesce(length(trim(coalesce(_reason, ''))), 0) < 5 then
    raise exception 'اكتب سبب التجديد';
  end if;
  if _amount_paid_egp is not null and _amount_paid_egp < 0 then
    raise exception 'المبلغ المدفوع لا يمكن أن يكون سالبًا';
  end if;
  if _amount_paid_egp is not null and coalesce(_amount_paid_egp, 0) > 0
     and coalesce(v_method, '') not in ('cash', 'bank_transfer', 'wallet', 'card', 'other') then
    raise exception 'طريقة التحصيل غير صالحة';
  end if;

  v_sub_id := public.platform_admin_manage_subscription(
    _tenant_id,
    'active'::public.tenant_status,
    'active'::public.subscription_status,
    _plan_id,
    _period_start,
    _period_end,
    null,
    _custom_price_egp,
    greatest(1, ceil(extract(epoch from (_period_end - _period_start)) / 86400))::integer,
    _reason
  );

  if coalesce(_amount_paid_egp, 0) > 0 then
    v_number := 'CAFE-' || to_char(now() at time zone 'UTC', 'YYYYMMDD') || '-' ||
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    insert into public.platform_billing_records(
      invoice_number, tenant_id, subscription_id, subtotal_egp, discount_amount_egp,
      amount_egp, status, payment_method, reference, description,
      period_start, period_end, paid_at, created_by
    ) values (
      v_number, _tenant_id, v_sub_id, _amount_paid_egp, 0,
      _amount_paid_egp, 'paid', v_method, nullif(trim(coalesce(_reference, '')), ''),
      'تحصيل تجديد اشتراك ' || v_plan.name_ar,
      _period_start, _period_end, coalesce(_paid_at, now()), v_actor
    ) returning id into v_billing_id;

    insert into public.audit_logs(tenant_id, actor_id, action, entity_type, entity_id, summary, details)
    values (
      null, v_actor, 'billing_record.created', 'platform_billing_record', v_billing_id,
      'تسجيل تحصيل تجديد كافيه: ' || v_tenant.name,
      jsonb_build_object('reason', _reason, 'after', (select to_jsonb(b) from public.platform_billing_records b where b.id = v_billing_id))
    );
  end if;

  return coalesce(v_billing_id, v_sub_id);
end;
$function$;

revoke all on function private.platform_admin_renew_subscription(uuid,uuid,timestamptz,timestamptz,numeric,numeric,text,text,timestamptz,text) from public, anon;
grant execute on function private.platform_admin_renew_subscription(uuid,uuid,timestamptz,timestamptz,numeric,numeric,text,text,timestamptz,text) to authenticated;

create or replace function public.platform_admin_renew_subscription(
  _tenant_id uuid,
  _plan_id uuid,
  _period_start timestamptz,
  _period_end timestamptz,
  _custom_price_egp numeric,
  _amount_paid_egp numeric,
  _payment_method text,
  _reference text,
  _paid_at timestamptz,
  _reason text
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select private.platform_admin_renew_subscription(
    _tenant_id, _plan_id, _period_start, _period_end, _custom_price_egp,
    _amount_paid_egp, _payment_method, _reference, _paid_at, _reason
  )
$function$;

revoke all on function public.platform_admin_renew_subscription(uuid,uuid,timestamptz,timestamptz,numeric,numeric,text,text,timestamptz,text) from public, anon;
grant execute on function public.platform_admin_renew_subscription(uuid,uuid,timestamptz,timestamptz,numeric,numeric,text,text,timestamptz,text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Who owes what, and when the period runs out.
-- ---------------------------------------------------------------------------
create or replace function public.platform_admin_collection_dues(_horizon_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_actor uuid := auth.uid();
  v_horizon integer := greatest(0, coalesce(_horizon_days, 30));
  v_out jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;

  with latest as (
    select distinct on (s.tenant_id)
      s.tenant_id, s.id as subscription_id, s.status, s.current_period_end, s.trial_ends_at,
      s.custom_price_egp, s.plan_snapshot
    from public.subscriptions s
    order by s.tenant_id, s.created_at desc
  ),
  money as (
    select
      b.tenant_id,
      coalesce(sum(b.amount_egp) filter (where b.status = 'pending'), 0) as outstanding,
      coalesce(sum(b.amount_egp) filter (where b.status = 'pending' and b.due_at is not null and b.due_at < now()), 0) as overdue,
      max(b.paid_at) filter (where b.status = 'paid') as last_paid_at
    from public.platform_billing_records b
    group by b.tenant_id
  ),
  rows as (
    select
      t.id as tenant_id,
      t.name,
      t.phone,
      t.status as tenant_status,
      p.name_ar as plan_name,
      l.status as subscription_status,
      coalesce(l.current_period_end, l.trial_ends_at) as period_end,
      case when coalesce(l.current_period_end, l.trial_ends_at) is null then null
           else ceil(extract(epoch from (coalesce(l.current_period_end, l.trial_ends_at) - now())) / 86400)::integer end as days_left,
      coalesce(m.outstanding, 0) as outstanding,
      coalesce(m.overdue, 0) as overdue,
      m.last_paid_at,
      coalesce(l.custom_price_egp, (l.plan_snapshot ->> 'price_egp')::numeric, 0) as price_egp,
      exists (
        select 1 from public.tenant_report_settings s
        where s.tenant_id = t.id and s.telegram_chat_id is not null and s.enabled
      ) as telegram_linked
    from public.tenants t
    left join latest l on l.tenant_id = t.id
    left join public.subscription_plans p on p.id = (select s.plan_id from public.subscriptions s where s.id = l.subscription_id)
    left join money m on m.tenant_id = t.id
    where coalesce(t.is_archived, false) = false
      and coalesce(t.is_demo, false) = false
  )
  select coalesce(jsonb_agg(to_jsonb(r) order by r.days_left nulls last, r.overdue desc), '[]'::jsonb)
  into v_out
  from rows r
  where r.outstanding > 0
     or r.overdue > 0
     or (r.days_left is not null and r.days_left <= v_horizon)
     or r.subscription_status is null;

  return v_out;
end;
$function$;

revoke all on function public.platform_admin_collection_dues(integer) from public, anon;
grant execute on function public.platform_admin_collection_dues(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) A reminder that actually leaves: queued to the cafe's own Telegram chat.
-- ---------------------------------------------------------------------------
alter table public.telegram_outbox
  drop constraint if exists telegram_outbox_kind_check;
alter table public.telegram_outbox
  add constraint telegram_outbox_kind_check check (kind in ('shift', 'stocktake', 'notice'));

create or replace function public.platform_admin_queue_tenant_notice(
  _tenant_id uuid,
  _text text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_linked boolean;
  v_id uuid;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;
  if coalesce(length(trim(coalesce(_text, ''))), 0) < 5 then
    raise exception 'نص التذكير قصير جدًا';
  end if;

  select exists (
    select 1 from public.tenant_report_settings s
    where s.tenant_id = _tenant_id and s.telegram_chat_id is not null and s.enabled
  ) into v_linked;

  if not v_linked then
    return jsonb_build_object('queued', false, 'reason', 'no_telegram');
  end if;

  insert into public.telegram_outbox (tenant_id, kind, payload)
  values (_tenant_id, 'notice', jsonb_build_object('text', trim(_text)))
  returning id into v_id;

  insert into public.audit_logs(tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  values (_tenant_id, v_actor, 'tenant_notice.queued', 'tenant', _tenant_id,
    'إرسال تذكير للكافيه على تليجرام', jsonb_build_object('after', jsonb_build_object('text', trim(_text))));

  return jsonb_build_object('queued', true, 'outbox_id', v_id);
end;
$function$;

revoke all on function public.platform_admin_queue_tenant_notice(uuid,text) from public, anon;
grant execute on function public.platform_admin_queue_tenant_notice(uuid,text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Did the notices actually go out?
-- ---------------------------------------------------------------------------
create or replace function public.platform_admin_notification_health(_limit integer default 40)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_actor uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(_limit, 40), 1), 200);
  v_out jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'expiry', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
      from (
        select n.id, t.name as tenant_name, n.kind, n.days_left, n.period_end,
               n.notified_at, n.attempts, n.last_error, n.created_at
        from public.platform_expiry_notices n
        join public.tenants t on t.id = n.tenant_id
        order by n.created_at desc
        limit v_limit
      ) x
    ), '[]'::jsonb),
    'signups', coalesce((
      select jsonb_agg(to_jsonb(y) order by y.created_at desc)
      from (
        select s.tenant_id, s.tenant_name, s.signed_up_at, s.notified_at, s.attempts, s.last_error, s.created_at
        from public.platform_signup_notifications s
        order by s.created_at desc
        limit v_limit
      ) y
    ), '[]'::jsonb),
    'tenant_notices', coalesce((
      select jsonb_agg(to_jsonb(z) order by z.created_at desc)
      from (
        select o.id, t.name as tenant_name, o.kind, o.payload ->> 'text' as text,
               o.sent_at, o.created_at
        from public.telegram_outbox o
        join public.tenants t on t.id = o.tenant_id
        where o.kind = 'notice'
        order by o.created_at desc
        limit v_limit
      ) z
    ), '[]'::jsonb),
    'counts', (
      select jsonb_build_object(
        'expiry_failed', (select count(*) from public.platform_expiry_notices where notified_at is null and attempts > 0),
        'expiry_pending', (select count(*) from public.platform_expiry_notices where notified_at is null),
        'signup_failed', (select count(*) from public.platform_signup_notifications where notified_at is null and attempts > 0),
        'notices_pending', (select count(*) from public.telegram_outbox where kind = 'notice' and sent_at is null)
      )
    )
  ) into v_out;

  return v_out;
end;
$function$;

revoke all on function public.platform_admin_notification_health(integer) from public, anon;
grant execute on function public.platform_admin_notification_health(integer) to authenticated;

commit;
