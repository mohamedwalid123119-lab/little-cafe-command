-- Assertions for 20261224200000_restore_support_session_has_module.sql
--
-- The regression this guards: a platform admin inside an active OPERATIONAL
-- support session must pass has_module for that tenant (reports, inventory and
-- every other gated RPC), while a platform admin without a session must not, a
-- read-only session must not, and a cafe owner must keep working as before.
--
-- Schema used (from the migrations):
--   public.platform_support_sessions(id, tenant_id, actor_id, reason, access_mode,
--                                    expires_at, ended_at)
--   public.user_roles(user_id, role public.app_role)   role 'platform_admin'
--   public.memberships(tenant_id, user_id, role, is_active, modules)
--   public.subscriptions(tenant_id, plan_id, plan_snapshot, created_at)
--   public.subscription_plans(id, features)
--
-- Run after the migrations, in the same style as the other assertion files.

do $support_session_has_module_assert$
declare
  v_tenant uuid := '90000000-0000-0000-0000-00000000a001';
  v_other_tenant uuid := '90000000-0000-0000-0000-00000000a002';
  v_admin uuid := '90000000-0000-0000-0000-00000000b001';
  v_owner uuid := '90000000-0000-0000-0000-00000000b002';
  v_session uuid := '90000000-0000-0000-0000-00000000c001';
  v_plan uuid := '90000000-0000-0000-0000-00000000d001';
begin
  insert into public.tenants (id, name, is_archived)
  values (v_tenant, 'assert tenant', false),
         (v_other_tenant, 'assert other tenant', false)
  on conflict (id) do nothing;

  insert into public.subscription_plans (id, name, price_egp, duration_days, features)
  values (v_plan, 'assert plan', 0, 30, '{"reports": true, "inventory": true}'::jsonb)
  on conflict (id) do nothing;

  insert into public.subscriptions (tenant_id, plan_id, status, starts_at, ends_at)
  values (v_tenant, v_plan, 'active', now() - interval '1 day', now() + interval '29 days');

  insert into public.memberships (tenant_id, user_id, role, is_active)
  values (v_tenant, v_owner, 'owner', true)
  on conflict do nothing;

  insert into public.user_roles (user_id, role)
  values (v_admin, 'platform_admin')
  on conflict do nothing;

  -- 1) the cafe owner still passes
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  if not public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: cafe owner should pass has_module(reports)';
  end if;

  -- 2) platform admin without any support session does not pass
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  if public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: platform admin without a support session must not pass has_module(reports)';
  end if;

  -- 3) a read-only session still does not pass (it is not an operational session)
  insert into public.platform_support_sessions (id, tenant_id, actor_id, reason, access_mode, expires_at)
  values (v_session, v_tenant, v_admin, 'assertion: read only', 'read_only', now() + interval '1 hour');

  if public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: read-only support session must not pass has_module(reports)';
  end if;

  -- 4) an active operational session passes — this is the regression being fixed
  update public.platform_support_sessions
     set access_mode = 'operational'
   where id = v_session;

  if not public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: active operational support session must pass has_module(reports)';
  end if;

  -- 5) the session is scoped to its tenant
  if public.has_module(v_other_tenant, 'reports') then
    raise exception 'FAIL: support session must not authorize a different tenant';
  end if;

  -- 6) an expired session is refused again
  update public.platform_support_sessions
     set expires_at = now() - interval '1 minute'
   where id = v_session;

  if public.has_module(v_tenant, 'reports') then
    raise exception 'FAIL: expired support session must not pass has_module';
  end if;

  raise notice 'support session has_module assertions passed';
end
$support_session_has_module_assert$;
