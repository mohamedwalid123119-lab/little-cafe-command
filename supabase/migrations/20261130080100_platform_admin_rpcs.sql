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
              AND (s.trial_ends_at IS NOT NULL AND s.trial_ends_at > now()))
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
  v_trial_days integer;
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


-- Public plans are visible on signup; hidden/inactive plans remain visible to
-- existing subscribers and platform administrators for account management.
DROP POLICY IF EXISTS "plans readable" ON public.subscription_plans;
CREATE POLICY "plans readable" ON public.subscription_plans
  FOR SELECT TO authenticated
  USING (
    (is_active AND is_public)
    OR public.has_role(auth.uid(), 'platform_admin'::public.app_role)
    OR EXISTS (
      SELECT 1
      FROM public.subscriptions s
      WHERE s.plan_id = subscription_plans.id
        AND public.is_tenant_member(s.tenant_id)
    )
  );

-- Tenant members can read a narrowly-scoped access state without receiving
-- broad subscription-management privileges. This drives the in-app blocked banner.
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
  v_can_operate boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE tenant_id = _tenant AND user_id = auth.uid() AND is_active
  ) THEN
    RAISE EXCEPTION 'غير مصرح بقراءة حالة هذا الحساب'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_tenant FROM public.tenants WHERE id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'الكافيه غير موجود'; END IF;

  SELECT * INTO v_sub
  FROM public.subscriptions
  WHERE tenant_id = _tenant
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_tenant.status = 'suspended'::public.tenant_status THEN
    v_state := 'admin_suspended';
  ELSIF v_tenant.status = 'cancelled'::public.tenant_status
     OR v_sub.status = 'cancelled'::public.subscription_status THEN
    v_state := 'cancelled';
  ELSIF v_sub.status = 'paused'::public.subscription_status THEN
    v_state := 'paused';
  ELSIF v_sub.status = 'suspended'::public.subscription_status THEN
    v_state := 'subscription_suspended';
  ELSIF v_sub.status = 'past_due'::public.subscription_status
     AND v_sub.grace_period_ends_at IS NOT NULL
     AND v_sub.grace_period_ends_at > now() THEN
    v_state := 'grace';
  ELSIF v_sub.status = 'expired'::public.subscription_status
     OR (v_sub.status = 'trialing'::public.subscription_status
         AND (v_sub.trial_ends_at IS NULL OR v_sub.trial_ends_at <= now()))
     OR (v_sub.status = 'active'::public.subscription_status
         AND v_sub.current_period_end IS NOT NULL
         AND v_sub.current_period_end <= now())
     OR (v_sub.status = 'past_due'::public.subscription_status) THEN
    v_state := 'expired';
  END IF;

  v_can_operate := public.tenant_is_writable(_tenant);

  RETURN jsonb_build_object(
    'tenant_id', _tenant,
    'tenant_status', v_tenant.status,
    'subscription_status', v_sub.status,
    'access_state', v_state,
    'can_operate', v_can_operate,
    'admin_suspension_reason', v_tenant.admin_suspension_reason,
    'trial_ends_at', v_sub.trial_ends_at,
    'current_period_end', v_sub.current_period_end,
    'grace_period_ends_at', v_sub.grace_period_ends_at,
    'features', coalesce((
      SELECT p.features
      FROM public.subscriptions sub
      JOIN public.subscription_plans p ON p.id = sub.plan_id
      WHERE sub.tenant_id = _tenant
      ORDER BY sub.created_at DESC
      LIMIT 1
    ), '{}'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_my_tenant_access_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_tenant_access_state(uuid) TO authenticated;

-- Platform-wide analytics are aggregated in the database and expose no order/customer rows.
CREATE OR REPLACE FUNCTION public.platform_admin_sales_analytics(
  _from timestamptz,
  _to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_from timestamptz := coalesce(_from, now() - interval '30 days');
  v_to timestamptz := coalesce(_to, now());
  v_result jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح: تقارير المنصة لمالك المنصة فقط'
      USING ERRCODE = '42501';
  END IF;
  IF v_from >= v_to THEN RAISE EXCEPTION 'الفترة الزمنية غير صالحة'; END IF;

  WITH windowed_orders AS (
    SELECT o.tenant_id, o.status, o.total, o.created_at
    FROM public.orders o
    WHERE o.created_at >= v_from AND o.created_at <= v_to
  ),
  tenant_rollup AS (
    SELECT
      t.id AS tenant_id,
      t.name,
      t.status AS tenant_status,
      t.created_at AS joined_at,
      count(o.tenant_id)::bigint AS activity_count,
      count(o.tenant_id) FILTER (WHERE o.status = 'completed')::bigint AS completed_orders,
      coalesce(sum(o.total) FILTER (WHERE o.status = 'completed'), 0)::numeric AS completed_order_value,
      max(o.created_at) AS last_activity
    FROM public.tenants t
    LEFT JOIN windowed_orders o ON o.tenant_id = t.id
    WHERE NOT t.is_demo
      AND t.status <> 'cancelled'::public.tenant_status
    GROUP BY t.id, t.name, t.status, t.created_at
  ),
  status_rollup AS (
    SELECT status, count(*)::bigint AS order_count
    FROM windowed_orders
    GROUP BY status
  )
  SELECT jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'totals', (
      SELECT jsonb_build_object(
        'cafes', count(*),
        'cafes_with_completed_orders', count(*) FILTER (WHERE completed_orders > 0),
        'order_activity', coalesce(sum(activity_count), 0),
        'completed_orders', coalesce(sum(completed_orders), 0),
        'completed_order_value', coalesce(sum(completed_order_value), 0)
      )
      FROM tenant_rollup
    ),
    'status_breakdown', (
      SELECT coalesce(jsonb_object_agg(status, order_count), '{}'::jsonb)
      FROM status_rollup
    ),
    'top_sales', (
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      FROM (
        SELECT * FROM tenant_rollup
        WHERE completed_order_value > 0
        ORDER BY completed_order_value DESC, completed_orders DESC
        LIMIT 10
      ) x
    ),
    'lowest_sales', (
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      FROM (
        SELECT * FROM tenant_rollup
        ORDER BY completed_order_value ASC, completed_orders ASC, name
        LIMIT 10
      ) x
    ),
    'most_active', (
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      FROM (
        SELECT * FROM tenant_rollup
        ORDER BY activity_count DESC, last_activity DESC NULLS LAST
        LIMIT 10
      ) x
    ),
    'least_active', (
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      FROM (
        SELECT * FROM tenant_rollup
        ORDER BY activity_count ASC, last_activity ASC NULLS FIRST
        LIMIT 10
      ) x
    )
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.platform_admin_sales_analytics(timestamptz,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_sales_analytics(timestamptz,timestamptz) TO authenticated;

-- Plan feature flags are enforced in PostgreSQL, not only hidden in the UI.
CREATE OR REPLACE FUNCTION public.has_module(_tenant uuid, _module text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.tenant_id = _tenant
      AND m.user_id = auth.uid()
      AND m.is_active
      AND (m.role = 'owner' OR _module = ANY (coalesce(m.modules, public.role_default_modules(m.role))))
      AND NOT EXISTS (
        SELECT 1
        FROM (
          SELECT s.plan_id
          FROM public.subscriptions s
          WHERE s.tenant_id = _tenant
          ORDER BY s.created_at DESC
          LIMIT 1
        ) current_subscription
        JOIN public.subscription_plans p ON p.id = current_subscription.plan_id
        WHERE jsonb_typeof(p.features) = 'object'
          AND p.features ? _module
          AND coalesce((p.features ->> _module)::boolean, true) = false
      )
  );
$function$;

-- Enforce plan quotas at the database boundary, including inserts performed by RPCs.
CREATE OR REPLACE FUNCTION public.enforce_subscription_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
    (TG_OP = 'INSERT' AND NEW.is_active) OR (TG_OP = 'UPDATE' AND NEW.is_active AND NOT OLD.is_active)
  ) THEN
    v_limit := CASE
      WHEN jsonb_typeof(v_plan.features) = 'object'
        AND v_plan.features ? 'multi_branch'
        AND coalesce((v_plan.features ->> 'multi_branch')::boolean, true) = false
      THEN 1
      ELSE v_plan.max_branches
    END;
    SELECT count(*) INTO v_count FROM public.branches WHERE tenant_id = v_tenant AND is_active;
  ELSIF TG_TABLE_NAME = 'memberships' AND (
    (TG_OP = 'INSERT' AND NEW.is_active) OR (TG_OP = 'UPDATE' AND NEW.is_active AND NOT OLD.is_active)
  ) THEN
    v_limit := v_plan.max_users;
    SELECT count(*) INTO v_count FROM public.memberships WHERE tenant_id = v_tenant AND is_active;
  ELSIF TG_TABLE_NAME = 'products' AND (
    (TG_OP = 'INSERT' AND NEW.is_active) OR (TG_OP = 'UPDATE' AND NEW.is_active AND NOT OLD.is_active)
  ) THEN
    v_limit := v_plan.max_products;
    SELECT count(*) INTO v_count FROM public.products WHERE tenant_id = v_tenant AND is_active;
  ELSIF TG_TABLE_NAME = 'orders' AND TG_OP = 'INSERT' THEN
    v_limit := v_plan.max_orders_per_month;
    SELECT count(*) INTO v_count FROM public.orders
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

DROP TRIGGER IF EXISTS enforce_plan_branch_limit ON public.branches;
CREATE TRIGGER enforce_plan_branch_limit
BEFORE INSERT OR UPDATE OF is_active ON public.branches
FOR EACH ROW EXECUTE FUNCTION public.enforce_subscription_limits();

DROP TRIGGER IF EXISTS enforce_plan_user_limit ON public.memberships;
CREATE TRIGGER enforce_plan_user_limit
BEFORE INSERT OR UPDATE OF is_active ON public.memberships
FOR EACH ROW EXECUTE FUNCTION public.enforce_subscription_limits();

DROP TRIGGER IF EXISTS enforce_plan_product_limit ON public.products;
CREATE TRIGGER enforce_plan_product_limit
BEFORE INSERT OR UPDATE OF is_active ON public.products
FOR EACH ROW EXECUTE FUNCTION public.enforce_subscription_limits();

DROP TRIGGER IF EXISTS enforce_plan_order_limit ON public.orders;
CREATE TRIGGER enforce_plan_order_limit
BEFORE INSERT ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.enforce_subscription_limits();

REVOKE ALL ON FUNCTION public.enforce_subscription_limits() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_upsert_plan(uuid,text,text,numeric,integer,integer,integer,integer,jsonb,boolean,boolean,integer,text,integer,integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_upsert_plan(uuid,text,text,numeric,integer,integer,integer,integer,jsonb,boolean,boolean,integer,text,integer,integer,integer) TO authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_manage_subscription(uuid,public.tenant_status,public.subscription_status,uuid,timestamptz,timestamptz,timestamptz,numeric,integer,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_manage_subscription(uuid,public.tenant_status,public.subscription_status,uuid,timestamptz,timestamptz,timestamptz,numeric,integer,text) TO authenticated;

REVOKE ALL ON FUNCTION public.tenant_is_writable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tenant_is_writable(uuid) TO authenticated;
