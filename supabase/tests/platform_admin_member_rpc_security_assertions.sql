-- Run against the complete platform-admin schema after applying migrations.
-- Public member RPCs must be self-contained SECURITY DEFINER entry points,
-- executable only by authenticated platform administrators.
DO $platform_member_rpc_wrappers$
DECLARE
  v_list_definition text;
  v_update_definition text;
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

  SELECT pg_get_functiondef('public.platform_admin_list_tenant_members(uuid)'::regprocedure)
    INTO v_list_definition;
  SELECT pg_get_functiondef('public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text)'::regprocedure)
    INTO v_update_definition;

  IF position('private.' IN lower(v_list_definition)) > 0
     OR position('private.' IN lower(v_update_definition)) > 0 THEN
    RAISE EXCEPTION 'Public member RPCs must not depend on private-schema execution privileges';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.platform_admin_list_tenant_members(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Authenticated role cannot execute the platform member RPCs';
  END IF;

  IF has_function_privilege('anon', 'public.platform_admin_list_tenant_members(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous role must not execute the platform member RPCs';
  END IF;
END
$platform_member_rpc_wrappers$;
