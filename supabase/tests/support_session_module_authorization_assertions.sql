-- Assertions for 20261224200000_restore_support_session_has_module.sql
--
-- The regression this guards: a platform admin inside an active OPERATIONAL
-- support session must pass has_module for that tenant (the reports RPC and
-- every other gated module), while the same admin without a session must not,
-- and cafe staff keep exactly the access their own modules give them.
--
-- Schema used (from the migrations): public.platform_support_sessions
-- (id, tenant_id, actor_id, reason, access_mode, expires_at, ended_at),
-- public.user_roles(user_id, role), public.memberships(tenant_id, user_id,
-- role, modules, is_active), public.subscriptions(tenant_id, plan_id, status,
-- current_period_start, current_period_end), public.subscription_plans(id,
-- code, name_ar, price_monthly_egp, features).

do $support_session_has_module_assert$
declare
  v_tenant uuid := '90000000-0000-0000-0000-00000000a001';
  v_other_tenant uuid := '90000000-0000-0000-0000-00000000a002';
  v_admin uuid := '90000000-0000-0000-0000-00000000b001';
  v_owner uuid := '90000000-0000-0000-0000-00000000b002';
  v_cashier uuid := '90000000-0000-0000-0000-00000000b003';
  v_plan uuid := '90000000-0000-0000-0000-00000000d001';
  v_session uuid;
begin
  insert into auth.users (id, email)
  values (v_admin, 'has-module-admin@example.test'),
         (v_owner, 'has-module-owner@example.test'),
         (v_cashier, 'has-module-cashier@example.test');

  insert into public.tenants (id, name, created_by)
  values (v_tenant, 'has_module fixture cafe', v_admin),
         (v_other_tenant, 'has_module other cafe', v_admin);

  insert into public.subscription_plans (id, code, name_ar, price_monthly_egp, features)
  values (v_plan, 'assert_plan', 'خطة اختبار', 0, '{"reports": true, "pos": true}'::jsonb);

  insert into public.subscriptions (tenant_id, plan_id, status, current_period_start, current_period_end)
  values (v_tenant, v_plan, 'active', now() - interval '1 day', now() + interval '29 days');

  insert into public.memberships (tenant_id, user_id, role, is_active, modules)
  values (v_tenant, v_owner, 'owner', true, null),
         (v_tenant, v_cashier, 'cashier', true, '{pos}'::text[]);

  insert into public.user_roles (user_id, role)
  values (v_admin, 'platform_admin');

  -- 1) the cafe owner keeps full access to reports
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  if not public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: cafe owner should pass has_module(reports)';
  end if;

  -- 2) the cashier keeps only the modules the membership grants
  perform set_config('request.jwt.claim.sub', v_cashier::text, true);
  if public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: cashier must not pass has_module(reports)';
  end if;
  if not public.has_module(v_tenant, 'pos') then
    raise exception 'FAIL: cashier must still pass has_module(pos)';
  end if;

  -- 3) a platform admin without a support session gets nothing extra
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  if public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: platform admin without a support session must not pass has_module(reports)';
  end if;

  -- 4) an active operational support session passes — this is the regression
  v_session := public.platform_admin_start_support_session(v_tenant, 'has_module assertion run', 20);

  if not public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: active operational support session must pass has_module(reports)';
  end if;

  -- 5) the session stays scoped to its own tenant
  if public.has_module(v_other_tenant, 'reports') then
    raise exception 'FAIL: support session must not authorize a different tenant';
  end if;

  -- 6) ending the session closes the access again
  perform public.platform_admin_end_support_session(v_session, 'assertion finished');

  if public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: ended support session must not pass has_module(reports)';
  end if;

  raise notice 'support session has_module assertions passed';
end
$support_session_has_module_assert$;
