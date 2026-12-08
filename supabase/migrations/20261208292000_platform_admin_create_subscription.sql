-- Activating a subscription for a cafe that never had one.
--
-- Subscriptions are sold by hand now and the money arrives outside the system, so the
-- control centre has to be able to open one. Until now it could not: the subscriptions
-- screen lists public.subscriptions joined to public.tenants, so a cafe with no
-- subscription row never appeared anywhere, and there was no create path at all.
--
-- One audited call does the whole activation: it creates the subscription (plan, period,
-- price override), records the money collected for it as a paid platform billing record
-- with the date the money actually arrived, and writes both audit rows.
--
-- Expiry needs no job. public.get_my_tenant_access_state already returns 'expired' once
-- an active subscription's current_period_end has passed, and public.tenant_is_writable
-- already refuses writes from that moment, so the cafe stops on its own on the date set
-- here. Nothing schedules anything and no other row is rewritten.

create or replace function private.platform_admin_create_subscription(
  _tenant_id uuid,
  _plan_id uuid,
  _period_start timestamptz,
  _period_end timestamptz,
  _billing_period_days integer default null,
  _custom_price_egp numeric default null,
  _amount_paid_egp numeric default null,
  _paid_at timestamptz default null,
  _payment_method text default null,
  _reference text default null,
  _reason text default null
) returns uuid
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
  v_start timestamptz;
  v_end timestamptz;
  v_days integer;
  v_number text;
  v_tz text;
  v_reason text := nullif(trim(coalesce(_reason, '')), '');
  v_method text := coalesce(nullif(trim(coalesce(_payment_method, '')), ''), 'cash');
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: تفعيل الاشتراكات لمالك المنصة فقط' using errcode = '42501';
  end if;

  select * into v_tenant from public.tenants where id = _tenant_id;
  if not found then raise exception 'الكافيه غير موجود'; end if;
  if coalesce(v_tenant.is_archived, false) then
    raise exception 'هذا الكافيه مؤرشف. أخرجه من الأرشيف قبل تفعيل اشتراكه';
  end if;
  if exists (select 1 from public.subscriptions s where s.tenant_id = _tenant_id) then
    raise exception 'هذا الكافيه عنده اشتراك بالفعل. استخدم "إدارة" لتعديله أو تجديده';
  end if;

  select * into v_plan from public.subscription_plans where id = _plan_id;
  if not found then raise exception 'اختر باقة صالحة'; end if;
  if not v_plan.is_active then raise exception 'هذه الباقة غير مفعلة'; end if;

  if v_reason is null then raise exception 'اكتب سبب تفعيل الاشتراك'; end if;

  v_days := coalesce(_billing_period_days, v_plan.billing_period_days, 30);
  if v_days not between 1 and 3650 then raise exception 'مدة الاشتراك غير صالحة'; end if;

  -- The date he picks is the last day the cafe works, so the period runs to the end of
  -- that day in the cafe's own timezone, and the app reports the subscription expired
  -- from the next morning. date_trunc alone would use the server's UTC day and cut the
  -- period short by the cafe's offset.
  v_tz := coalesce(nullif(trim(v_tenant.timezone), ''), 'Africa/Cairo');
  v_start := coalesce(_period_start, date_trunc('day', now() at time zone v_tz) at time zone v_tz);
  v_end := coalesce(_period_end, v_start + make_interval(days => v_days));
  v_end := (date_trunc('day', v_end at time zone v_tz) + interval '1 day' - interval '1 second') at time zone v_tz;
  if v_end <= v_start then
    raise exception 'تاريخ نهاية الفترة يجب أن يكون بعد تاريخ البداية';
  end if;

  if _custom_price_egp is not null and _custom_price_egp < 0 then
    raise exception 'السعر المخصص لا يمكن أن يكون سالبًا';
  end if;
  if _amount_paid_egp is not null and _amount_paid_egp < 0 then
    raise exception 'المبلغ المدفوع لا يمكن أن يكون سالبًا';
  end if;
  if _amount_paid_egp is not null and v_method not in ('cash', 'bank_transfer', 'wallet', 'card', 'other') then
    raise exception 'طريقة التحصيل غير صالحة';
  end if;

  -- manage_subscription owns the subscription row, its plan snapshot and its history.
  -- A cafe that was only on trial becomes active. A suspended or cancelled cafe keeps its
  -- access status, so activation never quietly lifts an administrative stop.
  v_sub_id := public.platform_admin_manage_subscription(
    _tenant_id,
    (case when v_tenant.status = 'trial'::public.tenant_status
      then 'active'::public.tenant_status else v_tenant.status end),
    'active'::public.subscription_status,
    _plan_id, v_start, v_end, null, _custom_price_egp, v_days, v_reason
  );

  if _amount_paid_egp is not null then
    v_number := 'CAFE-' || to_char(now() at time zone 'UTC', 'YYYYMMDD') || '-' ||
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    insert into public.platform_billing_records(
      invoice_number, tenant_id, subscription_id, subtotal_egp, discount_amount_egp,
      amount_egp, status, payment_method, reference, description,
      period_start, period_end, paid_at, created_by
    ) values (
      v_number, _tenant_id, v_sub_id, _amount_paid_egp, 0,
      _amount_paid_egp, 'paid', v_method, nullif(trim(coalesce(_reference, '')), ''),
      'تحصيل اشتراك ' || v_plan.name_ar,
      v_start, v_end, coalesce(_paid_at, now()), v_actor
    ) returning id into v_billing_id;

    insert into public.audit_logs(tenant_id, actor_id, action, entity_type, entity_id, summary, details)
    values (
      null, v_actor, 'billing_record.created', 'platform_billing_record', v_billing_id,
      'تسجيل تحصيل اشتراك كافيه: ' || v_tenant.name,
      jsonb_build_object('after', (select to_jsonb(b) from public.platform_billing_records b where b.id = v_billing_id))
    );
  end if;

  insert into public.audit_logs(tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  values (
    null, v_actor, 'tenant.subscription_created', 'tenant', _tenant_id,
    'تفعيل اشتراك كافيه: ' || v_tenant.name,
    jsonb_build_object(
      'reason', v_reason,
      'plan_id', _plan_id,
      'plan_name', v_plan.name_ar,
      'period_start', v_start,
      'period_end', v_end,
      'billing_period_days', v_days,
      'custom_price_egp', _custom_price_egp,
      'amount_paid_egp', _amount_paid_egp,
      'paid_at', case when _amount_paid_egp is null then null else coalesce(_paid_at, now()) end,
      'payment_method', case when _amount_paid_egp is null then null else v_method end,
      'billing_record_id', v_billing_id
    )
  );

  return v_sub_id;
end;
$function$;

revoke all on function private.platform_admin_create_subscription(uuid,uuid,timestamptz,timestamptz,integer,numeric,numeric,timestamptz,text,text,text) from public, anon, authenticated;

create or replace function public.platform_admin_create_subscription(
  _tenant_id uuid,
  _plan_id uuid,
  _period_start timestamptz,
  _period_end timestamptz,
  _billing_period_days integer default null,
  _custom_price_egp numeric default null,
  _amount_paid_egp numeric default null,
  _paid_at timestamptz default null,
  _payment_method text default null,
  _reference text default null,
  _reason text default null
) returns uuid
language sql
security definer
set search_path = ''
as $function$
  -- SECURITY DEFINER like every other public wrapper here: client roles have no usage on
  -- the private schema, so an invoker wrapper cannot reach its own implementation.
  select private.platform_admin_create_subscription(
    _tenant_id, _plan_id, _period_start, _period_end, _billing_period_days,
    _custom_price_egp, _amount_paid_egp, _paid_at, _payment_method, _reference, _reason
  );
$function$;

revoke all on function public.platform_admin_create_subscription(uuid,uuid,timestamptz,timestamptz,integer,numeric,numeric,timestamptz,text,text,text) from public, anon;
grant execute on function public.platform_admin_create_subscription(uuid,uuid,timestamptz,timestamptz,integer,numeric,numeric,timestamptz,text,text,text) to authenticated;
