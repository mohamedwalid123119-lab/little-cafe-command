-- Secure platform-owner RPCs. All writes are checked against auth.uid()
-- and the platform_admin role inside PostgreSQL; browser-provided roles are ignored.

CREATE OR REPLACE FUNCTION public.tenant_is_writable(_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenants t
    WHERE t.id = _tenant
      AND t.status IN ('trial'::public.tenant_status, 'active'::public.tenant_status)
      AND (
        NOT EXISTS (
          SELECT 1
          FROM public.subscriptions s
          WHERE s.tenant_id = t.id
        )
        OR EXISTS (
          SELECT 1
          FROM public.subscriptions s
          WHERE s.id = (
            SELECT s2.id
            FROM public.subscriptions s2
            WHERE s2.tenant_id = t.id
            ORDER BY s2.created_at DESC
            LIMIT 1
          )
          AND (
            (s.status = 'trialing'::public.subscription_status
              AND (s.trial_ends_at IS NULL OR s.trial_ends_at > now()))
            OR
            (s.status = 'active'::public.subscription_status
              AND (s.current_period_end IS NULL OR s.current_period_end > now()))
            OR
            (s.status = 'past_due'::public.subscription_status
              AND s.grace_period_ends_at IS NOT NULL
              AND s.grace_period_ends_at > now())
          )
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_upsert_plan(
  _plan_id uuid,
  _code text,
  _name_ar text,
  _price_egp numeric,
  _billing_period_days integer,
  _max_branches integer,
  _max_users integer,
  _trial_days integer,
  _features jsonb,
  _is_active boolean,
  _is_public boolean,
  _sort_order integer,
  _description text,
  _grace_period_days integer,
  _max_products integer,
  _max_orders_per_month integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_id uuid;
  v_before jsonb;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = v_actor AND role = 'platform_admin'::public.app_role
  ) THEN
    RAISE EXCEPTION 'غير مصرح: إدارة الباقات لمالك المنصة فقط'
      USING ERRCODE = '42501';
  END IF;

  IF nullif(trim(_code), '') IS NULL
     OR nullif(trim(_name_ar), '') IS NULL
     OR _price_egp IS NULL OR _price_egp < 0
     OR _billing_period_days IS NULL OR _billing_period_days NOT BETWEEN 1 AND 3650
     OR _trial_days IS NULL OR _trial_days NOT BETWEEN 0 AND 365
     OR _grace_period_days IS NULL OR _grace_period_days NOT BETWEEN 0 AND 365
     OR coalesce(_max_branches, 0) < 0
     OR coalesce(_max_users, 0) < 0
     OR coalesce(_max_products, 0) < 0
     OR coalesce(_max_orders_per_month, 0) < 0
  THEN
    RAISE EXCEPTION 'بيانات الباقة غير صالحة';
  END IF;

  IF _plan_id IS NOT NULL THEN
    SELECT to_jsonb(p) INTO v_before
    FROM public.subscription_plans p
    WHERE p.id = _plan_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير موجودة'; END IF;
  END IF;

  IF _plan_id IS NULL THEN
    INSERT INTO public.subscription_plans (
      code, name_ar, price_monthly_egp, price_egp, billing_period_days,
      max_branches, max_users, trial_days, features, is_active, is_public,
      sort_order, description, grace_period_days, max_products,
      max_orders_per_month, updated_at
    ) VALUES (
      trim(_code), trim(_name_ar),
      round((_price_egp * 30.0 / _billing_period_days)::numeric, 2),
      _price_egp, _billing_period_days, _max_branches, _max_users,
      _trial_days, coalesce(_features, '{}'::jsonb), _is_active, _is_public,
      coalesce(_sort_order, 0), nullif(trim(_description), ''),
      _grace_period_days, _max_products, _max_orders_per_month, now()
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.subscription_plans
    SET code = trim(_code),
        name_ar = trim(_name_ar),
        price_monthly_egp = round((_price_egp * 30.0 / _billing_period_days)::numeric, 2),
        price_egp = _price_egp,
        billing_period_days = _billing_period_days,
        max_branches = _max_branches,
        max_users = _max_users,
        trial_days = _trial_days,
        features = coalesce(_features, '{}'::jsonb),
        is_active = _is_active,
        is_public = _is_public,
        sort_order = coalesce(_sort_order, 0),
        description = nullif(trim(_description), ''),
        grace_period_days = _grace_period_days,
        max_products = _max_products,
        max_orders_per_month = _max_orders_per_month,
        updated_at = now()
    WHERE id = _plan_id
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.audit_logs (
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  ) VALUES (
    NULL, v_actor,
    CASE WHEN _plan_id IS NULL THEN 'plan.created' ELSE 'plan.updated' END,
    'subscription_plan', v_id,
    CASE WHEN _plan_id IS NULL THEN 'تم إنشاء باقة' ELSE 'تم تعديل باقة' END || ': ' || trim(_name_ar),
    jsonb_build_object(
      'before', v_before,
      'after', jsonb_build_object(
        'id', v_id, 'code', trim(_code), 'name_ar', trim(_name_ar),
        'price_egp', _price_egp, 'billing_period_days', _billing_period_days,
        'max_branches', _max_branches, 'max_users', _max_users,
        'trial_days', _trial_days, 'features', coalesce(_features, '{}'::jsonb),
        'is_active', _is_active, 'is_public', _is_public,
        'grace_period_days', _grace_period_days, 'max_products', _max_products,
        'max_orders_per_month', _max_orders_per_month
      )
    )
  );

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_manage_subscription(
  _tenant_id uuid,
  _tenant_status public.tenant_status,
  _subscription_status public.subscription_status,
  _plan_id uuid,
  _period_start timestamptz,
  _period_end timestamptz,
  _trial_ends_at timestamptz,
  _custom_price_egp numeric,
  _billing_period_days integer,
  _reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant public.tenants%ROWTYPE;
  v_sub public.subscriptions%ROWTYPE;
  v_before jsonb;
  v_subscription_id uuid;
  v_plan_id uuid;
  v_status public.subscription_status;
  v_tenant_status public.tenant_status;
  v_start timestamptz;
  v_end timestamptz;
  v_trial_end timestamptz;
  v_days integer;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = v_actor AND role = 'platform_admin'::public.app_role
  ) THEN
    RAISE EXCEPTION 'غير مصرح: إدارة الاشتراكات لمالك المنصة فقط'
      USING ERRCODE = '42501';
  END IF;

  IF nullif(trim(_reason), '') IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل سبب الإجراء';
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = _tenant_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الكافيه غير موجود'; END IF;

  SELECT * INTO v_sub
  FROM public.subscriptions
  WHERE tenant_id = _tenant_id
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  v_before := CASE WHEN v_sub.id IS NULL THEN NULL ELSE to_jsonb(v_sub) END;
  v_plan_id := coalesce(_plan_id, v_sub.plan_id);
  IF v_plan_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.subscription_plans WHERE id = v_plan_id
  ) THEN
    RAISE EXCEPTION 'يجب اختيار باقة صالحة';
  END IF;

  SELECT billing_period_days INTO v_days
  FROM public.subscription_plans WHERE id = v_plan_id;

  v_days := coalesce(_billing_period_days, v_sub.billing_period_days, v_days, 30);
  IF v_days NOT BETWEEN 1 AND 3650 THEN RAISE EXCEPTION 'مدة الاشتراك غير صالحة'; END IF;

  v_status := coalesce(_subscription_status, v_sub.status, 'trialing'::public.subscription_status);
  v_tenant_status := coalesce(_tenant_status, v_tenant.status);
  v_start := coalesce(_period_start, v_sub.current_period_start, now());
  v_end := coalesce(_period_end, v_sub.current_period_end);
  v_trial_end := coalesce(_trial_ends_at, v_sub.trial_ends_at);

  IF v_end IS NOT NULL AND v_end <= v_start THEN
    RAISE EXCEPTION 'تاريخ نهاية الفترة يجب أن يكون بعد تاريخ البداية';
  END IF;
  IF _custom_price_egp IS NOT NULL AND _custom_price_egp < 0 THEN
    RAISE EXCEPTION 'السعر المخصص لا يمكن أن يكون سالبًا';
  END IF;

  UPDATE public.tenants
  SET status = v_tenant_status,
      admin_suspended_at = CASE WHEN v_tenant_status = 'suspended'::public.tenant_status
        THEN coalesce(admin_suspended_at, now()) ELSE NULL END,
      admin_suspended_by = CASE WHEN v_tenant_status = 'suspended'::public.tenant_status
        THEN v_actor ELSE NULL END,
      admin_suspension_reason = CASE WHEN v_tenant_status = 'suspended'::public.tenant_status
        THEN trim(_reason) ELSE NULL END,
      updated_at = now()
  WHERE id = _tenant_id;

  IF v_sub.id IS NULL THEN
    INSERT INTO public.subscriptions (
      tenant_id, plan_id, status, trial_ends_at, current_period_start,
      current_period_end, billing_period_days, custom_price_egp,
      paused_at, pause_reason, grace_period_ends_at, updated_at
    ) VALUES (
      _tenant_id, v_plan_id, v_status, v_trial_end, v_start,
      coalesce(v_end, CASE WHEN v_status = 'active'::public.subscription_status
        THEN v_start + make_interval(days => v_days) ELSE NULL END),
      v_days, _custom_price_egp,
      CASE WHEN v_status = 'paused'::public.subscription_status THEN now() ELSE NULL END,
      CASE WHEN v_status = 'paused'::public.subscription_status THEN trim(_reason) ELSE NULL END,
      CASE WHEN v_status = 'past_due'::public.subscription_status
        THEN now() + make_interval(days => (SELECT grace_period_days FROM public.subscription_plans WHERE id = v_plan_id))
        ELSE NULL END,
      now()
    ) RETURNING id INTO v_subscription_id;
  ELSE
    UPDATE public.subscriptions
    SET plan_id = v_plan_id,
        status = v_status,
        trial_ends_at = v_trial_end,
        current_period_start = v_start,
        current_period_end = v_end,
        billing_period_days = v_days,
        custom_price_egp = _custom_price_egp,
        paused_at = CASE WHEN v_status = 'paused'::public.subscription_status
          THEN coalesce(paused_at, now()) ELSE NULL END,
        pause_reason = CASE WHEN v_status = 'paused'::public.subscription_status
          THEN trim(_reason) ELSE NULL END,
        grace_period_ends_at = CASE WHEN v_status = 'past_due'::public.subscription_status
          THEN coalesce(grace_period_ends_at, now() + make_interval(days => (SELECT grace_period_days FROM public.subscription_plans WHERE id = v_plan_id)))
          ELSE NULL END,
        updated_at = now()
    WHERE id = v_sub.id
    RETURNING id INTO v_subscription_id;
  END IF;

  INSERT INTO public.subscription_history (
    tenant_id, subscription_id, event, from_status, to_status,
    plan_id, note, created_by
  ) VALUES (
    _tenant_id, v_subscription_id, 'platform_admin_update',
    v_sub.status, v_status, v_plan_id, trim(_reason), v_actor
  );

  INSERT INTO public.audit_logs (
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  ) VALUES (
    NULL, v_actor, 'tenant.subscription_updated', 'tenant', _tenant_id,
    'تم تحديث حساب واشتراك كافيه: ' || v_tenant.name,
    jsonb_build_object(
      'reason', trim(_reason),
      'before', jsonb_build_object(
        'tenant_status', v_tenant.status,
        'subscription', v_before
      ),
      'after', jsonb_build_object(
        'tenant_status', v_tenant_status,
        'subscription_status', v_status,
        'plan_id', v_plan_id,
        'period_start', v_start,
        'period_end', coalesce(v_end, CASE WHEN v_status = 'active'::public.subscription_status
          THEN v_start + make_interval(days => v_days) ELSE NULL END),
        'trial_ends_at', v_trial_end,
        'billing_period_days', v_days,
        'custom_price_egp', _custom_price_egp
      )
    )
  );

  RETURN v_subscription_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.platform_admin_upsert_plan(uuid,text,text,numeric,integer,integer,integer,integer,jsonb,boolean,boolean,integer,text,integer,integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_upsert_plan(uuid,text,text,numeric,integer,integer,integer,integer,jsonb,boolean,boolean,integer,text,integer,integer,integer) TO authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_manage_subscription(uuid,public.tenant_status,public.subscription_status,uuid,timestamptz,timestamptz,timestamptz,numeric,integer,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_manage_subscription(uuid,public.tenant_status,public.subscription_status,uuid,timestamptz,timestamptz,timestamptz,numeric,integer,text) TO authenticated;

REVOKE ALL ON FUNCTION public.tenant_is_writable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tenant_is_writable(uuid) TO authenticated;
