-- Restore support-session authorization inside public.has_module.
--
-- Why this exists:
--   20261130181000_support_session_module_authorization.sql made has_module accept
--   an active operational support session as its first branch, so platform staff
--   opening a tenant through the control panel could read the tenant's reports.
--   20261201150000_preserve_legacy_plan_feature_entitlements.sql redefined
--   has_module (to handle legacy array/object plan features) and dropped that
--   branch. After it, every RPC gated on has_module — detailed_profit_report and
--   the rest — answered "ليس لديك صلاحية عرض التقارير" inside a support session,
--   even though the session was active and audited.
--
-- What this does: keeps the legacy-feature logic from 20261201150000 exactly as
-- it is, and puts the support-session check back in front of it. A cafe owner is
-- unaffected (the membership branch already covers them); this only restores the
-- documented support path.
--
-- It does not widen anything else: a platform admin without an active support
-- session for that tenant still gets false, exactly like any other non-member.

CREATE OR REPLACE FUNCTION public.has_module(_tenant uuid, _module text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT public.platform_admin_has_operational_support_session(_tenant)
    OR EXISTS (
      SELECT 1
      FROM public.memberships m
      WHERE m.tenant_id = _tenant
        AND m.user_id = auth.uid()
        AND m.is_active
        AND (
          m.role = 'owner'
          OR _module = ANY (coalesce(m.modules, public.role_default_modules(m.role)))
        )
        AND NOT EXISTS (
          SELECT 1
          FROM (
            SELECT s.plan_id, s.plan_snapshot
            FROM public.subscriptions s
            WHERE s.tenant_id = _tenant
            ORDER BY s.created_at DESC
            LIMIT 1
          ) current_subscription
          JOIN public.subscription_plans p
            ON p.id = current_subscription.plan_id
          CROSS JOIN LATERAL (
            SELECT coalesce(
              nullif(current_subscription.plan_snapshot -> 'features', 'null'::jsonb),
              p.features,
              '{}'::jsonb
            ) AS features
          ) effective_features
          WHERE
            (
              jsonb_typeof(effective_features.features) = 'object'
              AND effective_features.features ? _module
              AND coalesce((effective_features.features ->> _module)::boolean, true) = false
            )
            OR (
              jsonb_typeof(effective_features.features) = 'array'
              AND NOT (
                effective_features.features ? _module
                OR effective_features.features ? 'all'
              )
            )
            OR jsonb_typeof(effective_features.features) NOT IN ('object', 'array')
        )
    );
$function$;

REVOKE ALL ON FUNCTION public.has_module(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_module(uuid, text) TO authenticated;
