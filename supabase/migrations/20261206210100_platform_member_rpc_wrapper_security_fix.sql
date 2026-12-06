-- Keep platform member RPCs callable through hardened public wrappers.
-- Private implementations continue to enforce auth.uid() and platform_admin role.
ALTER FUNCTION public.platform_admin_list_tenant_members(uuid)
  SECURITY DEFINER;
ALTER FUNCTION public.platform_admin_list_tenant_members(uuid)
  SET search_path = '';

ALTER FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) SECURITY DEFINER;
ALTER FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) SET search_path = '';

REVOKE ALL ON FUNCTION public.platform_admin_list_tenant_members(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_list_tenant_members(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) TO authenticated;
