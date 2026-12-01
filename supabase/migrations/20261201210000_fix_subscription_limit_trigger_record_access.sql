CREATE OR REPLACE FUNCTION public.enforce_subscription_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_row jsonb;
  v_old jsonb;
  v_tenant uuid;
  v_plan public.subscription_plans%ROWTYPE;
  v_limit integer;
  v_count bigint;
  v_is_active boolean;
  v_was_active boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := to_jsonb(OLD);
    v_tenant := OLD.tenant_id;
  ELSE
    v_row := to_jsonb(NEW);
    v_tenant := NEW.tenant_id;
  END IF;
  IF TG_OP = 'UPDATE' THEN v_old := to_jsonb(OLD); END IF;

  SELECT p.* INTO v_plan
  FROM public.subscriptions s
  JOIN public.subscription_plans p ON p.id = s.plan_id
  WHERE s.tenant_id = v_tenant
  ORDER BY s.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'branches' THEN
    v_is_active := coalesce((v_row ->> 'is_active')::boolean, false);
    v_was_active := coalesce((v_old ->> 'is_active')::boolean, false);
    IF (TG_OP = 'INSERT' AND v_is_active)
       OR (TG_OP = 'UPDATE' AND v_is_active AND NOT v_was_active) THEN
      v_limit := CASE
        WHEN jsonb_typeof(v_plan.features) = 'object'
          AND v_plan.features ? 'multi_branch'
          AND coalesce((v_plan.features ->> 'multi_branch')::boolean, true) = false THEN 1
        WHEN jsonb_typeof(v_plan.features) = 'array'
          AND NOT (v_plan.features ? 'multi_branch' OR v_plan.features ? 'all') THEN 1
        ELSE v_plan.max_branches
      END;
      SELECT count(*) INTO v_count FROM public.branches
      WHERE tenant_id = v_tenant AND is_active;
    END IF;
  ELSIF TG_TABLE_NAME = 'memberships' THEN
    v_is_active := coalesce((v_row ->> 'is_active')::boolean, false);
    v_was_active := coalesce((v_old ->> 'is_active')::boolean, false);
    IF (TG_OP = 'INSERT' AND v_is_active)
       OR (TG_OP = 'UPDATE' AND v_is_active AND NOT v_was_active) THEN
      v_limit := v_plan.max_users;
      SELECT count(*) INTO v_count FROM public.memberships
      WHERE tenant_id = v_tenant AND is_active;
    END IF;
  ELSIF TG_TABLE_NAME = 'products' THEN
    v_is_active := coalesce((v_row ->> 'is_active')::boolean, false);
    v_was_active := coalesce((v_old ->> 'is_active')::boolean, false);
    IF (TG_OP = 'INSERT' AND v_is_active)
       OR (TG_OP = 'UPDATE' AND v_is_active AND NOT v_was_active) THEN
      v_limit := v_plan.max_products;
      SELECT count(*) INTO v_count FROM public.products
      WHERE tenant_id = v_tenant AND is_active;
    END IF;
  ELSIF TG_TABLE_NAME = 'orders' AND TG_OP = 'INSERT' THEN
    v_limit := v_plan.max_orders_per_month;
    SELECT count(*) INTO v_count FROM public.orders
    WHERE tenant_id = v_tenant
      AND created_at >= date_trunc('month', now())
      AND created_at < date_trunc('month', now()) + interval '1 month';
  ELSE
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF v_limit IS NOT NULL AND coalesce(v_count, 0) >= v_limit THEN
    RAISE EXCEPTION 'تم الوصول إلى الحد الأقصى المسموح به في باقتك (%).', v_limit
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.enforce_subscription_limits() FROM PUBLIC, anon, authenticated;