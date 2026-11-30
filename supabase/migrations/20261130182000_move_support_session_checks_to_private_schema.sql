CREATE OR REPLACE FUNCTION private.platform_admin_has_support_session(_tenant uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT auth.uid() IS NOT NULL
    AND public.has_role(auth.uid(), 'platform_admin'::public.app_role)
    AND EXISTS (
      SELECT 1 FROM public.platform_support_sessions s
      WHERE s.tenant_id = _tenant
        AND s.actor_id = auth.uid()
        AND s.access_mode IN ('read_only', 'operational')
        AND s.ended_at IS NULL
        AND s.expires_at > now()
    );
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_has_support_session(_tenant uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
  SELECT private.platform_admin_has_support_session(_tenant);
$function$;

CREATE OR REPLACE FUNCTION private.platform_admin_has_operational_support_session(_tenant uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT auth.uid() IS NOT NULL
    AND public.has_role(auth.uid(), 'platform_admin'::public.app_role)
    AND EXISTS (
      SELECT 1 FROM public.platform_support_sessions s
      WHERE s.tenant_id = _tenant
        AND s.actor_id = auth.uid()
        AND s.access_mode = 'operational'
        AND s.ended_at IS NULL
        AND s.expires_at > now()
    );
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_has_operational_support_session(_tenant uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
  SELECT private.platform_admin_has_operational_support_session(_tenant);
$function$;

REVOKE ALL ON FUNCTION private.platform_admin_has_support_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.platform_admin_has_support_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION private.platform_admin_has_operational_support_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.platform_admin_has_operational_support_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_has_support_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_has_support_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_has_operational_support_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_has_operational_support_session(uuid) TO authenticated;
