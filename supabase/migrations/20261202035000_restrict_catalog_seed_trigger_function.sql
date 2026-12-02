-- This function is invoked only by the tenant INSERT trigger.
-- It must not be callable as a public RPC by API roles.
begin;

revoke all on function public.seed_catalog_after_tenant_insert()
  from public, anon, authenticated, service_role;

commit;
