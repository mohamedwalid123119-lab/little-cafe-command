-- Time-bounded, read-only support sessions. The operator remains the real signed-in
-- platform administrator; no tenant credentials or identity impersonation are used.

CREATE TABLE IF NOT EXISTS public.platform_support_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 1000),
  access_mode text NOT NULL DEFAULT 'read_only' CHECK (access_mode = 'read_only'),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  ended_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_support_sessions_active_idx
  ON public.platform_support_sessions (actor_id, tenant_id, expires_at DESC)
  WHERE ended_at IS NULL;

ALTER TABLE public.platform_support_sessions ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS platform_support_one_active_per_actor_idx
  ON public.platform_support_sessions (actor_id)
  WHERE ended_at IS NULL;

DROP POLICY IF EXISTS platform_admin_read_own_support_sessions
  ON public.platform_support_sessions;
CREATE POLICY platform_admin_read_own_support_sessions
  ON public.platform_support_sessions
  FOR SELECT TO authenticated
  USING (
    actor_id = auth.uid()
    AND public.has_role(auth.uid(), 'platform_admin'::public.app_role)
  );

CREATE OR REPLACE FUNCTION public.platform_admin_has_support_session(_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT auth.uid() IS NOT NULL
    AND public.has_role(auth.uid(), 'platform_admin'::public.app_role)
    AND EXISTS (
      SELECT 1
      FROM public.platform_support_sessions s
      WHERE s.tenant_id = _tenant
        AND s.actor_id = auth.uid()
        AND s.access_mode = 'read_only'
        AND s.ended_at IS NULL
        AND s.expires_at > now()
    );
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_start_support_session(
  _tenant_id uuid,
  _reason text,
  _duration_minutes integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant_name text;
  v_session_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح: جلسات الدعم لمالك المنصة فقط'
      USING ERRCODE = '42501';
  END IF;
  IF nullif(trim(_reason), '') IS NULL OR length(trim(_reason)) < 5 THEN
    RAISE EXCEPTION 'اكتب سببًا واضحًا لجلسة الدعم';
  END IF;
  IF _duration_minutes NOT BETWEEN 5 AND 60 THEN
    RAISE EXCEPTION 'مدة جلسة الدعم يجب أن تكون بين 5 و60 دقيقة';
  END IF;

  SELECT name INTO v_tenant_name
  FROM public.tenants WHERE id = _tenant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'الكافيه غير موجود'; END IF;

  UPDATE public.platform_support_sessions
  SET ended_at = now(), ended_reason = 'expired'
  WHERE actor_id = v_actor AND ended_at IS NULL AND expires_at <= now();

  IF EXISTS (
    SELECT 1 FROM public.platform_support_sessions
    WHERE actor_id = v_actor AND ended_at IS NULL AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'أنهِ جلسة الدعم الحالية قبل فتح جلسة جديدة';
  END IF;

  v_expires_at := now() + make_interval(mins => _duration_minutes);
  INSERT INTO public.platform_support_sessions (
    tenant_id, actor_id, reason, access_mode, expires_at
  ) VALUES (
    _tenant_id, v_actor, trim(_reason), 'read_only', v_expires_at
  ) RETURNING id INTO v_session_id;

  INSERT INTO public.audit_logs (
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  ) VALUES (
    NULL, v_actor, 'support_session.started', 'support_session', v_session_id,
    'بدأت جلسة دعم للمنشأة: ' || v_tenant_name,
    jsonb_build_object(
      'tenant_id', _tenant_id, 'reason', trim(_reason),
      'access_mode', 'read_only', 'expires_at', v_expires_at
    )
  );

  RETURN v_session_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_end_support_session(
  _session_id uuid,
  _reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_session public.platform_support_sessions%ROWTYPE;
  v_tenant_name text;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح: إنهاء جلسة الدعم لمالك المنصة فقط'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.platform_support_sessions
  SET ended_at = now(),
      ended_reason = coalesce(nullif(trim(_reason), ''), 'closed_by_admin')
  WHERE id = _session_id
    AND actor_id = v_actor
    AND ended_at IS NULL
  RETURNING * INTO v_session;

  IF NOT FOUND THEN RAISE EXCEPTION 'جلسة الدعم غير موجودة أو منتهية'; END IF;

  SELECT name INTO v_tenant_name FROM public.tenants WHERE id = v_session.tenant_id;

  INSERT INTO public.audit_logs (
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  ) VALUES (
    NULL, v_actor, 'support_session.ended', 'support_session', _session_id,
    'انتهت جلسة الدعم: ' || coalesce(v_tenant_name, v_session.tenant_id::text),
    jsonb_build_object(
      'tenant_id', v_session.tenant_id, 'reason', v_session.reason,
      'ended_reason', v_session.ended_reason, 'started_at', v_session.created_at,
      'expires_at', v_session.expires_at
    )
  );
END;
$function$;

-- Additive SELECT-only policies for operational tenant tables.
-- No INSERT/UPDATE/DELETE policy is created for support sessions.
DO $policy$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT c.table_name
    FROM information_schema.columns c
    JOIN pg_tables t
      ON t.schemaname = c.table_schema AND t.tablename = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = 'tenant_id'
      AND c.table_name NOT IN (
        'tenants', 'subscriptions', 'subscription_history', 'audit_logs',
        'subscription_plans', 'user_roles', 'platform_support_sessions'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('DROP POLICY IF EXISTS platform_support_read ON public.%I', r.table_name);
    EXECUTE format(
      'CREATE POLICY platform_support_read ON public.%I FOR SELECT TO authenticated USING (public.platform_admin_has_support_session(tenant_id))',
      r.table_name
    );
  END LOOP;
END;
$policy$;

REVOKE ALL ON FUNCTION public.platform_admin_has_support_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_has_support_session(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_start_support_session(uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_start_support_session(uuid,text,integer) TO authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_end_support_session(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_end_support_session(uuid,text) TO authenticated;
