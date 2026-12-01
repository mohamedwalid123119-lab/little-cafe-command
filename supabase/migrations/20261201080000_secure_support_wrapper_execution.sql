-- Preserve RLS support checks while keeping private helper RPCs uncallable directly.
-- The public wrappers run as their owner and retain auth.uid() from the request JWT.
CREATE OR REPLACE FUNCTION public.platform_admin_has_support_session(_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.platform_admin_has_support_session(_tenant);
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_has_operational_support_session(_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.platform_admin_has_operational_support_session(_tenant);
$function$;

-- Internal predicate; application logic reaches it through guarded helpers.
REVOKE EXECUTE ON FUNCTION public.tenant_is_writable(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_is_writable(uuid)
  TO postgres, service_role;

-- Remove accidental anon permission on the private feature mutation helper.
REVOKE ALL ON FUNCTION private.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer)
  TO authenticated;
