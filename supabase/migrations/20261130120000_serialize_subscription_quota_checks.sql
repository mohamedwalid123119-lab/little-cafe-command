-- Serialize quota checks per tenant so concurrent requests cannot exceed plan limits.
-- The tenant row lock is shared by branch, membership, product, and order triggers.

CREATE OR REPLACE FUNCTION public.enforce_subscription_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_tenant uuid := NEW.tenant_id;
  v_plan public.subscription_plans%ROWTYPE;
  v_limit integer;
  v_count bigint;
  v_should_check boolean := false;
BEGIN
  -- Serialize all quota-consuming writes for this tenant before counting rows.
  PERFORM 1
  FROM public.tenants
  WHERE id = v_tenant
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT p.* INTO v_plan
  FROM public.subscriptions s
  JOIN public.subscription_plans p ON p.id = s.plan_id
  WHERE s.tenant_id = v_tenant
  ORDER BY s.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'branches' THEN
    IF TG_OP = 'INSERT' THEN
      v_should_check := NEW.is_active;
    ELSIF TG_OP = 'UPDATE' THEN
      v_should_check := NEW.is_active AND NOT OLD.is_active;
    END IF;

    IF v_should_check THEN
      v_limit := CASE
        WHEN jsonb_typeof(v_plan.features) = 'object'
          AND v_plan.features ? 'multi_branch'
          AND coalesce((v_plan.features ->> 'multi_branch')::boolean, true) = false
        THEN 1
        ELSE v_plan.max_branches
      END;
      SELECT count(*) INTO v_count
      FROM public.branches
      WHERE tenant_id = v_tenant AND is_active;
    END IF;

  ELSIF TG_TABLE_NAME = 'memberships' THEN
    IF TG_OP = 'INSERT' THEN
      v_should_check := NEW.is_active;
    ELSIF TG_OP = 'UPDATE' THEN
      v_should_check := NEW.is_active AND NOT OLD.is_active;
    END IF;

    IF v_should_check THEN
      v_limit := v_plan.max_users;
      SELECT count(*) INTO v_count
      FROM public.memberships
      WHERE tenant_id = v_tenant AND is_active;
    END IF;

  ELSIF TG_TABLE_NAME = 'products' THEN
    IF TG_OP = 'INSERT' THEN
      v_should_check := NEW.is_active;
    ELSIF TG_OP = 'UPDATE' THEN
      v_should_check := NEW.is_active AND NOT OLD.is_active;
    END IF;

    IF v_should_check THEN
      v_limit := v_plan.max_products;
      SELECT count(*) INTO v_count
      FROM public.products
      WHERE tenant_id = v_tenant AND is_active;
    END IF;

  ELSIF TG_TABLE_NAME = 'orders' AND TG_OP = 'INSERT' THEN
    v_limit := v_plan.max_orders_per_month;
    SELECT count(*) INTO v_count
    FROM public.orders
    WHERE tenant_id = v_tenant
      AND created_at >= date_trunc('month', now())
      AND created_at < date_trunc('month', now()) + interval '1 month';
    v_should_check := true;
  ELSE
    RETURN NEW;
  END IF;

  IF v_should_check AND v_limit IS NOT NULL AND v_count >= v_limit THEN
    RAISE EXCEPTION 'تم الوصول إلى الحد الأقصى المسموح به في باقتك (%).', v_limit
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_subscription_limits() FROM PUBLIC, anon, authenticated;
