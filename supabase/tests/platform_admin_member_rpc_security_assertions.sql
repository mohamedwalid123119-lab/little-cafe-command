-- Run against the complete platform-admin schema after applying migrations.
-- Private member RPCs must be called through SECURITY DEFINER public wrappers,
-- while remaining executable only by authenticated users.
DO $platform_member_rpc_wrappers$
BEGIN
  IF NOT (
    SELECT prosecdef FROM pg_proc
    WHERE oid = 'public.platform_admin_list_tenant_members(uuid)'::regprocedure
  ) OR NOT (
    SELECT prosecdef FROM pg_proc
    WHERE oid = 'public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text)'::regprocedure
  ) THEN
    RAISE EXCEPTION 'Platform member RPC wrappers must run as SECURITY DEFINER';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.platform_admin_list_tenant_members(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Authenticated role cannot execute the platform member RPC wrappers';
  END IF;

  IF has_function_privilege('anon', 'public.platform_admin_list_tenant_members(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous role must not execute the platform member RPC wrappers';
  END IF;
END
$platform_member_rpc_wrappers$;
