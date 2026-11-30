-- Freeze plan entitlements and quota limits on each subscription. Plan edits affect future assignments;
-- existing subscribers only receive new settings after an explicit, audited refresh.
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS plan_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.subscriptions s
SET plan_snapshot=jsonb_build_object(
  'code',p.code,'name_ar',p.name_ar,'price_egp',p.price_egp,'billing_period_days',p.billing_period_days,
  'max_branches',p.max_branches,'max_users',p.max_users,'max_products',p.max_products,
  'max_orders_per_month',p.max_orders_per_month,'trial_days',p.trial_days,
  'grace_period_days',p.grace_period_days,'features',p.features,'captured_at',now()
)
FROM public.subscription_plans p
WHERE p.id=s.plan_id AND (s.plan_snapshot IS NULL OR s.plan_snapshot='{}'::jsonb);

ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_plan_snapshot_object_check;
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_plan_snapshot_object_check CHECK (jsonb_typeof(plan_snapshot)='object');

CREATE OR REPLACE FUNCTION public.capture_subscription_plan_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF NEW.plan_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.plan_id IS NOT DISTINCT FROM OLD.plan_id
     AND NEW.plan_snapshot IS NOT DISTINCT FROM OLD.plan_snapshot THEN RETURN NEW; END IF;
  SELECT jsonb_build_object(
    'code',p.code,'name_ar',p.name_ar,'price_egp',p.price_egp,'billing_period_days',p.billing_period_days,
    'max_branches',p.max_branches,'max_users',p.max_users,'max_products',p.max_products,
    'max_orders_per_month',p.max_orders_per_month,'trial_days',p.trial_days,
    'grace_period_days',p.grace_period_days,'features',p.features,'captured_at',now()
  ) INTO NEW.plan_snapshot FROM public.subscription_plans p WHERE p.id=NEW.plan_id;
  IF NEW.plan_snapshot IS NULL THEN RAISE EXCEPTION 'الباقة المحددة غير موجودة'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS capture_subscription_plan_snapshot ON public.subscriptions;
CREATE TRIGGER capture_subscription_plan_snapshot BEFORE INSERT OR UPDATE OF plan_id ON public.subscriptions
FOR EACH ROW EXECUTE FUNCTION public.capture_subscription_plan_snapshot();
REVOKE ALL ON FUNCTION public.capture_subscription_plan_snapshot() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.has_module(_tenant uuid,_module text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp
AS $$
SELECT EXISTS(
  SELECT 1 FROM public.memberships m
  WHERE m.tenant_id=_tenant AND m.user_id=auth.uid() AND m.is_active
    AND (m.role='owner' OR _module=ANY(coalesce(m.modules,public.role_default_modules(m.role))))
    AND NOT EXISTS(
      SELECT 1 FROM (
        SELECT s.plan_id,s.plan_snapshot FROM public.subscriptions s
        WHERE s.tenant_id=_tenant ORDER BY s.created_at DESC LIMIT 1
      ) current_sub
      JOIN public.subscription_plans p ON p.id=current_sub.plan_id
      WHERE jsonb_typeof(coalesce(current_sub.plan_snapshot->'features',p.features))='object'
        AND coalesce(current_sub.plan_snapshot->'features',p.features) ? _module
        AND coalesce((coalesce(current_sub.plan_snapshot->'features',p.features)->>_module)::boolean,true)=false
    )
);
$$;

CREATE OR REPLACE FUNCTION public.get_my_tenant_access_state(_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE v_tenant public.tenants%ROWTYPE; v_sub public.subscriptions%ROWTYPE; v_state text:='active'; v_can_operate boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships WHERE tenant_id=_tenant AND user_id=auth.uid() AND is_active) THEN
    RAISE EXCEPTION 'غير مصرح بقراءة حالة هذا الحساب' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_tenant FROM public.tenants WHERE id=_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'الكافيه غير موجود'; END IF;
  SELECT * INTO v_sub FROM public.subscriptions WHERE tenant_id=_tenant ORDER BY created_at DESC LIMIT 1;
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
  v_can_operate:=public.tenant_is_writable(_tenant);
  RETURN jsonb_build_object('tenant_id',_tenant,'tenant_status',v_tenant.status,'subscription_status',v_sub.status,
    'access_state',v_state,'can_operate',v_can_operate,'admin_suspension_reason',v_tenant.admin_suspension_reason,
    'trial_ends_at',v_sub.trial_ends_at,'current_period_end',v_sub.current_period_end,'grace_period_ends_at',v_sub.grace_period_ends_at,
    'features',coalesce(v_sub.plan_snapshot->'features',(SELECT p.features FROM public.subscription_plans p WHERE p.id=v_sub.plan_id),'{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.enforce_subscription_limits()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE
  v_tenant uuid:=NEW.tenant_id; v_sub public.subscriptions%ROWTYPE; v_plan public.subscription_plans%ROWTYPE;
  v_features jsonb; v_limit integer; v_count bigint; v_should_check boolean:=false;
BEGIN
  PERFORM 1 FROM public.tenants WHERE id=v_tenant FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO v_sub FROM public.subscriptions WHERE tenant_id=v_tenant ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO v_plan FROM public.subscription_plans WHERE id=v_sub.plan_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  v_features:=coalesce(v_sub.plan_snapshot->'features',v_plan.features);
  IF TG_TABLE_NAME='branches' THEN
    IF TG_OP='INSERT' THEN v_should_check:=NEW.is_active; ELSIF TG_OP='UPDATE' THEN v_should_check:=NEW.is_active AND NOT OLD.is_active; END IF;
    IF v_should_check THEN
      v_limit:=CASE WHEN jsonb_typeof(v_features)='object' AND v_features?'multi_branch'
        AND coalesce((v_features->>'multi_branch')::boolean,true)=false THEN 1
        WHEN v_sub.plan_snapshot?'max_branches' THEN nullif(v_sub.plan_snapshot->>'max_branches','')::integer ELSE v_plan.max_branches END;
      SELECT count(*) INTO v_count FROM public.branches WHERE tenant_id=v_tenant AND is_active;
    END IF;
  ELSIF TG_TABLE_NAME='memberships' THEN
    IF TG_OP='INSERT' THEN v_should_check:=NEW.is_active; ELSIF TG_OP='UPDATE' THEN v_should_check:=NEW.is_active AND NOT OLD.is_active; END IF;
    IF v_should_check THEN
      v_limit:=CASE WHEN v_sub.plan_snapshot?'max_users' THEN nullif(v_sub.plan_snapshot->>'max_users','')::integer ELSE v_plan.max_users END;
      SELECT count(*) INTO v_count FROM public.memberships WHERE tenant_id=v_tenant AND is_active;
    END IF;
  ELSIF TG_TABLE_NAME='products' THEN
    IF TG_OP='INSERT' THEN v_should_check:=NEW.is_active; ELSIF TG_OP='UPDATE' THEN v_should_check:=NEW.is_active AND NOT OLD.is_active; END IF;
    IF v_should_check THEN
      v_limit:=CASE WHEN v_sub.plan_snapshot?'max_products' THEN nullif(v_sub.plan_snapshot->>'max_products','')::integer ELSE v_plan.max_products END;
      SELECT count(*) INTO v_count FROM public.products WHERE tenant_id=v_tenant AND is_active;
    END IF;
  ELSIF TG_TABLE_NAME='orders' AND TG_OP='INSERT' THEN
    v_limit:=CASE WHEN v_sub.plan_snapshot?'max_orders_per_month' THEN nullif(v_sub.plan_snapshot->>'max_orders_per_month','')::integer ELSE v_plan.max_orders_per_month END;
    SELECT count(*) INTO v_count FROM public.orders WHERE tenant_id=v_tenant
      AND created_at>=date_trunc('month',now()) AND created_at<date_trunc('month',now())+interval '1 month';
    v_should_check:=true;
  ELSE RETURN NEW;
  END IF;
  IF v_should_check AND v_limit IS NOT NULL AND v_count>=v_limit THEN
    RAISE EXCEPTION 'تم الوصول إلى الحد الأقصى المسموح به في باقتك (%).',v_limit USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION private.platform_admin_refresh_subscription_snapshot(_tenant_id uuid,_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_actor uuid:=auth.uid(); v_sub public.subscriptions%ROWTYPE; v_before jsonb; v_snapshot jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor,'platform_admin'::public.app_role) THEN RAISE EXCEPTION 'غير مصرح' USING ERRCODE='42501'; END IF;
  IF coalesce(length(trim(_reason)),0)<5 THEN RAISE EXCEPTION 'اكتب سببًا واضحًا لتطبيق إعدادات الباقة'; END IF;
  PERFORM 1 FROM public.tenants WHERE id=_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الكافيه غير موجود'; END IF;
  SELECT * INTO v_sub FROM public.subscriptions WHERE tenant_id=_tenant_id ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'لا يوجد اشتراك لهذا الكافيه'; END IF;
  SELECT jsonb_build_object('code',p.code,'name_ar',p.name_ar,'price_egp',p.price_egp,
    'billing_period_days',p.billing_period_days,'max_branches',p.max_branches,'max_users',p.max_users,
    'max_products',p.max_products,'max_orders_per_month',p.max_orders_per_month,'trial_days',p.trial_days,
    'grace_period_days',p.grace_period_days,'features',p.features,'captured_at',now())
  INTO v_snapshot FROM public.subscription_plans p WHERE p.id=v_sub.plan_id;
  IF v_snapshot IS NULL THEN RAISE EXCEPTION 'الباقة المرتبطة بالاشتراك غير موجودة'; END IF;
  v_before:=v_sub.plan_snapshot;
  UPDATE public.subscriptions SET plan_snapshot=v_snapshot,updated_at=now() WHERE id=v_sub.id;
  INSERT INTO public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  VALUES(NULL,v_actor,'subscription.plan_snapshot_refreshed','tenant_subscription',v_sub.id,
    'تطبيق إعدادات الباقة الحالية على اشتراك الكافيه',
    jsonb_build_object('tenant_id',_tenant_id,'reason',trim(_reason),'before',v_before,'after',v_snapshot));
  RETURN v_sub.id;
END $$;

CREATE FUNCTION public.platform_admin_refresh_subscription_snapshot(_tenant_id uuid,_reason text)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT private.platform_admin_refresh_subscription_snapshot(_tenant_id,_reason) $$;
REVOKE ALL ON FUNCTION private.platform_admin_refresh_subscription_snapshot(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.platform_admin_refresh_subscription_snapshot(uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_refresh_subscription_snapshot(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_refresh_subscription_snapshot(uuid,text) TO authenticated;
