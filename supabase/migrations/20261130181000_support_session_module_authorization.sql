-- Let existing application RPCs recognize the scoped operational support context.
CREATE OR REPLACE FUNCTION public.has_module(_tenant uuid, _module text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT public.platform_admin_has_operational_support_session(_tenant)
    OR EXISTS (
      SELECT 1
      FROM public.memberships m
      WHERE m.tenant_id = _tenant
        AND m.user_id = auth.uid()
        AND m.is_active
        AND (m.role = 'owner' OR _module = ANY(coalesce(m.modules, public.role_default_modules(m.role))))
        AND NOT EXISTS (
          SELECT 1
          FROM (
            SELECT s.plan_id, s.plan_snapshot
            FROM public.subscriptions s
            WHERE s.tenant_id = _tenant
            ORDER BY s.created_at DESC
            LIMIT 1
          ) current_sub
          JOIN public.subscription_plans p ON p.id = current_sub.plan_id
          WHERE jsonb_typeof(coalesce(current_sub.plan_snapshot->'features', p.features)) = 'object'
            AND coalesce(current_sub.plan_snapshot->'features', p.features) ? _module
            AND coalesce((coalesce(current_sub.plan_snapshot->'features', p.features)->>_module)::boolean, true) = false
        )
    );
$function$;

CREATE OR REPLACE FUNCTION public.can_write(_tenant uuid, _module text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT public.platform_admin_has_operational_support_session(_tenant)
    OR (public.has_module(_tenant, _module) AND public.tenant_is_writable(_tenant));
$function$;

-- Team member names are visible only when the active support session targets
-- a tenant that actually owns the referenced membership.
DROP POLICY IF EXISTS platform_admin_support_member_profiles ON public.profiles;
CREATE POLICY platform_admin_support_member_profiles
ON public.profiles
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.user_id = profiles.id
      AND m.is_active
      AND public.platform_admin_has_support_session(m.tenant_id)
  )
);
