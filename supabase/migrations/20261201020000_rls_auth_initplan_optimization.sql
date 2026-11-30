-- Performance-only RLS rewrite: evaluate auth.uid() once per statement.
-- Policy predicates and authorization semantics remain unchanged.

ALTER POLICY "owners managers read audit" ON public.audit_logs
USING (
  ((tenant_id IS NOT NULL) AND (is_tenant_owner(tenant_id) OR has_module(tenant_id, 'employees'::text)))
  OR ((tenant_id IS NULL) AND has_role((SELECT auth.uid()), 'platform_admin'::app_role))
);

ALTER POLICY "cash sessions open" ON public.cash_sessions
WITH CHECK (
  can_write(tenant_id, 'pos'::text)
  AND opened_by = (SELECT auth.uid())
  AND status = 'open'::text
);

ALTER POLICY "movements insert" ON public.inventory_movements
WITH CHECK (
  can_write(tenant_id, 'inventory'::text)
  AND created_by = (SELECT auth.uid())
);

ALTER POLICY "members read memberships" ON public.memberships
USING (
  user_id = (SELECT auth.uid()) OR is_tenant_member(tenant_id)
);

ALTER POLICY "insert own profile" ON public.profiles
WITH CHECK (id = (SELECT auth.uid()));

ALTER POLICY "read own or teammates profile" ON public.profiles
USING (
  id = (SELECT auth.uid()) OR shares_tenant_with(id)
);

ALTER POLICY "update own profile" ON public.profiles
USING (id = (SELECT auth.uid()))
WITH CHECK (id = (SELECT auth.uid()));

ALTER POLICY "owners read subscription history" ON public.subscription_history
USING (
  has_module(tenant_id, 'settings'::text)
  OR has_role((SELECT auth.uid()), 'platform_admin'::app_role)
);

ALTER POLICY "plans readable" ON public.subscription_plans
USING (
  is_active OR has_role((SELECT auth.uid()), 'platform_admin'::app_role)
);

ALTER POLICY "owners read subscription" ON public.subscriptions
USING (
  has_module(tenant_id, 'settings'::text)
  OR has_role((SELECT auth.uid()), 'platform_admin'::app_role)
);

ALTER POLICY "users read own platform roles" ON public.user_roles
USING (user_id = (SELECT auth.uid()));
