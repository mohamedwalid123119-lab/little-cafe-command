-- Complete auth.uid() initplan optimization for tenant membership RLS.
-- Keeps the original authorization predicate unchanged.
ALTER POLICY "members read tenant" ON public.tenants
USING (
  is_tenant_member(id)
  OR has_role((SELECT auth.uid()), 'platform_admin'::app_role)
);
