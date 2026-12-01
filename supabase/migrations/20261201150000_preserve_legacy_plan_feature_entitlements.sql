-- Preserve plan entitlements for both legacy array and current object feature formats.
-- Legacy arrays contain enabled feature keys; the special "all" key enables every module.

CREATE OR REPLACE FUNCTION public.has_module(_tenant uuid, _module text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id = _tenant
      AND m.user_id = auth.uid()
      AND m.is_active
      AND (
        m.role = 'owner'
        OR _module = ANY (coalesce(m.modules, public.role_default_modules(m.role)))
      )
      AND NOT EXISTS (
        SELECT 1
        FROM (
          SELECT s.plan_id, s.plan_snapshot
          FROM public.subscriptions s
          WHERE s.tenant_id = _tenant
          ORDER BY s.created_at DESC
          LIMIT 1
        ) current_subscription
        JOIN public.subscription_plans p
          ON p.id = current_subscription.plan_id
        CROSS JOIN LATERAL (
          SELECT coalesce(
            nullif(current_subscription.plan_snapshot -> 'features', 'null'::jsonb),
            p.features,
            '{}'::jsonb
          ) AS features
        ) effective_features
        WHERE
          (
            jsonb_typeof(effective_features.features) = 'object'
            AND effective_features.features ? _module
            AND coalesce((effective_features.features ->> _module)::boolean, true) = false
          )
          OR (
            jsonb_typeof(effective_features.features) = 'array'
            AND NOT (
              effective_features.features ? _module
              OR effective_features.features ? 'all'
            )
          )
          OR jsonb_typeof(effective_features.features) NOT IN ('object', 'array')
      )
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.has_module(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_module(uuid, text) TO authenticated;

-- Enforce the multi-branch feature for legacy array-based plans as well.
CREATE OR REPLACE FUNCTION public.enforce_subscription_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tenant uuid;
  v_plan public.subscription_plans%ROWTYPE;
  v_limit integer;
  v_count bigint;
BEGIN
  v_tenant := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;

  SELECT p.* INTO v_plan
  FROM public.subscriptions s
  JOIN public.subscription_plans p ON p.id = s.plan_id
  WHERE s.tenant_id = v_tenant
  ORDER BY s.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'branches' AND (
    (TG_OP = 'INSERT' AND NEW.is_active)
    OR (TG_OP = 'UPDATE' AND NEW.is_active AND NOT OLD.is_active)
  ) THEN
    v_limit := CASE
      WHEN jsonb_typeof(v_plan.features) = 'object'
        AND v_plan.features ? 'multi_branch'
        AND coalesce((v_plan.features ->> 'multi_branch')::boolean, true) = false
      THEN 1
      WHEN jsonb_typeof(v_plan.features) = 'array'
        AND NOT (v_plan.features ? 'multi_branch' OR v_plan.features ? 'all')
      THEN 1
      ELSE v_plan.max_branches
    END;
    SELECT count(*) INTO v_count
    FROM public.branches
    WHERE tenant_id = v_tenant AND is_active;
  ELSIF TG_TABLE_NAME = 'memberships' AND (
    (TG_OP = 'INSERT' AND NEW.is_active)
    OR (TG_OP = 'UPDATE' AND NEW.is_active AND NOT OLD.is_active)
  ) THEN
    v_limit := v_plan.max_users;
    SELECT count(*) INTO v_count
    FROM public.memberships
    WHERE tenant_id = v_tenant AND is_active;
  ELSIF TG_TABLE_NAME = 'products' AND (
    (TG_OP = 'INSERT' AND NEW.is_active)
    OR (TG_OP = 'UPDATE' AND NEW.is_active AND NOT OLD.is_active)
  ) THEN
    v_limit := v_plan.max_products;
    SELECT count(*) INTO v_count
    FROM public.products
    WHERE tenant_id = v_tenant AND is_active;
  ELSIF TG_TABLE_NAME = 'orders' AND TG_OP = 'INSERT' THEN
    v_limit := v_plan.max_orders_per_month;
    SELECT count(*) INTO v_count
    FROM public.orders
    WHERE tenant_id = v_tenant
      AND created_at >= date_trunc('month', now())
      AND created_at < date_trunc('month', now()) + interval '1 month';
  ELSE
    RETURN NEW;
  END IF;

  IF v_limit IS NOT NULL AND v_count >= v_limit THEN
    RAISE EXCEPTION 'تم الوصول إلى الحد الأقصى المسموح به في باقتك (%).', v_limit
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_subscription_limits() FROM PUBLIC, anon, authenticated;
