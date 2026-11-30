-- Keep support-session internals private to trusted function owners.
-- Authenticated callers use the public, tenant-scoped support-session wrappers.
REVOKE EXECUTE ON FUNCTION private.platform_admin_has_support_session(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.platform_admin_has_operational_support_session(uuid)
  FROM PUBLIC, anon, authenticated;

-- Tenant writability is an internal predicate used by can_write().
-- Exposing it as a direct RPC would let clients probe tenant status by UUID.
REVOKE EXECUTE ON FUNCTION public.tenant_is_writable(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_is_writable(uuid)
  TO postgres, service_role;
