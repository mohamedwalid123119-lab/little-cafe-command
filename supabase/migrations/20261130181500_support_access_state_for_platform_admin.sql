CREATE OR REPLACE FUNCTION public.get_my_tenant_access_state(_tenant uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_tenant public.tenants%ROWTYPE;
  v_sub public.subscriptions%ROWTYPE;
  v_state text := 'active';
  v_support boolean := public.platform_admin_has_operational_support_session(_tenant);
  v_can_operate boolean;
  v_features jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT (
    v_support OR EXISTS (
      SELECT 1 FROM public.memberships
      WHERE tenant_id = _tenant AND user_id = auth.uid() AND is_active
    )
  ) THEN
    RAISE EXCEPTION 'غير مصرح بقراءة حالة هذا الحساب' USING ERRCODE='42501';
  END IF;

  SELECT * INTO v_tenant FROM public.tenants WHERE id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'الكافيه غير موجود'; END IF;
  SELECT * INTO v_sub FROM public.subscriptions WHERE tenant_id = _tenant ORDER BY created_at DESC LIMIT 1;

  IF v_tenant.status='suspended'::public.tenant_status THEN v_state:='admin_suspended';
  ELSIF v_tenant.status='cancelled'::public.tenant_status OR v_sub.status='cancelled'::public.subscription_status THEN v_state:='cancelled';
  ELSIF v_sub.status='paused'::public.subscription_status THEN v_state:='paused';
  ELSIF v_sub.status='suspended'::public.subscription_status THEN v_state:='subscription_suspended';
  ELSIF v_sub.status='past_due'::public.subscription_status AND v_sub.grace_period_ends_at IS NOT NULL AND v_sub.grace_period_ends_at>now() THEN v_state:='grace';
  ELSIF v_sub.status='expired'::public.subscription_status
    OR (v_sub.status='trialing'::public.subscription_status AND (v_sub.trial_ends_at IS NULL OR v_sub.trial_ends_at<=now()))
    OR (v_sub.status='active'::public.subscription_status AND v_sub.current_period_end IS NOT NULL AND v_sub.current_period_end<=now())
    OR v_sub.status='past_due'::public.subscription_status THEN v_state:='expired';
  END IF;

  v_can_operate := v_support OR public.tenant_is_writable(_tenant);
  v_features := CASE WHEN v_support THEN
    jsonb_build_object(
      'dashboard',true,'pos',true,'products',true,'recipes',true,'cost',true,
      'inventory',true,'purchasing',true,'suppliers',true,'expenses',true,
      'reports',true,'employees',true,'settings',true,'multi_branch',true,
      'qr_menu',true,'advanced_analytics',true
    )
    ELSE coalesce(
      v_sub.plan_snapshot->'features',
      (SELECT p.features FROM public.subscription_plans p WHERE p.id=v_sub.plan_id),
      '{}'::jsonb
    )
  END;

  RETURN jsonb_build_object(
    'tenant_id',_tenant,'tenant_status',v_tenant.status,'subscription_status',v_sub.status,
    'access_state',v_state,'can_operate',v_can_operate,
    'admin_suspension_reason',v_tenant.admin_suspension_reason,
    'trial_ends_at',v_sub.trial_ends_at,'current_period_end',v_sub.current_period_end,
    'grace_period_ends_at',v_sub.grace_period_ends_at,'features',v_features
  );
END;
$function$;