CREATE OR REPLACE FUNCTION public.platform_admin_manage_subscription(_tenant_id uuid, _tenant_status tenant_status, _subscription_status subscription_status, _plan_id uuid, _period_start timestamp with time zone, _period_end timestamp with time zone, _trial_ends_at timestamp with time zone, _custom_price_egp numeric, _billing_period_days integer, _reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
  v_trial_days integer;
  v_grace_days integer;
  v_plan_snapshot jsonb;
  v_apply_plan_snapshot boolean := false;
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

  SELECT billing_period_days, trial_days INTO v_days, v_trial_days
  FROM public.subscription_plans WHERE id = v_plan_id;

  SELECT jsonb_build_object(
    'code',p.code,'name_ar',p.name_ar,'price_egp',p.price_egp,
    'billing_period_days',p.billing_period_days,'max_branches',p.max_branches,
    'max_users',p.max_users,'max_products',p.max_products,
    'max_orders_per_month',p.max_orders_per_month,'trial_days',p.trial_days,
    'grace_period_days',p.grace_period_days,'features',p.features,'captured_at',now()
  ) INTO v_plan_snapshot FROM public.subscription_plans p WHERE p.id=v_plan_id;

  v_apply_plan_snapshot := v_sub.id IS NULL
    OR v_sub.plan_id IS DISTINCT FROM v_plan_id
    OR (_period_end IS NOT NULL AND (v_sub.current_period_end IS NULL OR _period_end > v_sub.current_period_end));
  IF v_sub.id IS NOT NULL AND NOT v_apply_plan_snapshot AND v_sub.plan_snapshot<>'{}'::jsonb THEN
    v_plan_snapshot:=v_sub.plan_snapshot;
  END IF;
  v_trial_days:=coalesce(nullif(v_plan_snapshot->>'trial_days','')::integer,v_trial_days);
  v_grace_days:=coalesce(nullif(v_plan_snapshot->>'grace_period_days','')::integer,
    (SELECT grace_period_days FROM public.subscription_plans WHERE id=v_plan_id));

  v_days := coalesce(_billing_period_days, v_sub.billing_period_days, v_days, 30);
  IF v_days NOT BETWEEN 1 AND 3650 THEN RAISE EXCEPTION 'مدة الاشتراك غير صالحة'; END IF;

  v_status := coalesce(_subscription_status, v_sub.status, 'trialing'::public.subscription_status);
  v_tenant_status := coalesce(_tenant_status, v_tenant.status);
  v_start := coalesce(_period_start, v_sub.current_period_start, now());
  v_end := coalesce(_period_end, v_sub.current_period_end);
  v_trial_end := coalesce(_trial_ends_at, v_sub.trial_ends_at);
  IF v_trial_end IS NULL AND v_status = 'trialing'::public.subscription_status THEN
    v_trial_end := v_start + make_interval(days => coalesce(v_trial_days, 14));
  END IF;
  IF v_end IS NULL AND v_status = 'active'::public.subscription_status THEN
    v_end := v_start + make_interval(days => v_days);
  END IF;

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
        THEN now() + make_interval(days => coalesce(v_grace_days,0))
        ELSE NULL END,
      now()
    ) RETURNING id INTO v_subscription_id;
  ELSE
    UPDATE public.subscriptions
    SET plan_id = v_plan_id,
        plan_snapshot = v_plan_snapshot,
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
          THEN coalesce(grace_period_ends_at, now() + make_interval(days => coalesce(v_grace_days,0)))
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
        'custom_price_egp', _custom_price_egp,
        'plan_snapshot', v_plan_snapshot
      )
    )
  );

  RETURN v_subscription_id;
END;
$function$
;
