DROP POLICY IF EXISTS "plans readable" ON public.subscription_plans;
CREATE POLICY "plans readable" ON public.subscription_plans
FOR SELECT TO authenticated
USING (
  (is_active AND is_public)
  OR public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role)
  OR EXISTS (
    SELECT 1
    FROM public.subscriptions s
    WHERE s.plan_id = subscription_plans.id
      AND public.is_tenant_member(s.tenant_id)
  )
);

CREATE INDEX IF NOT EXISTS tenants_admin_suspended_by_idx
  ON public.tenants (admin_suspended_by);
