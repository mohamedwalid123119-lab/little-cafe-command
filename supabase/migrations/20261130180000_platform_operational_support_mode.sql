-- Operational support mode: platform admins enter the real tenant application
-- under their own identity, with a time-limited, tenant-scoped, audited session.

ALTER TABLE public.platform_support_sessions
  ALTER COLUMN access_mode SET DEFAULT 'operational';

ALTER TABLE public.platform_support_sessions
  DROP CONSTRAINT IF EXISTS platform_support_sessions_access_mode_check;

ALTER TABLE public.platform_support_sessions
  ADD CONSTRAINT platform_support_sessions_access_mode_check
  CHECK (access_mode IN ('read_only', 'operational'));

CREATE OR REPLACE FUNCTION public.platform_admin_has_support_session(_tenant uuid)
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

CREATE OR REPLACE FUNCTION public.platform_admin_has_operational_support_session(_tenant uuid)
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

CREATE OR REPLACE FUNCTION public.platform_admin_start_support_session(
  _tenant_id uuid, _reason text, _duration_minutes integer
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_tenant_name text;
  v_session_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح: جلسات الدعم لمالك المنصة فقط' USING ERRCODE = '42501';
  END IF;
  IF nullif(trim(_reason), '') IS NULL OR length(trim(_reason)) < 5 THEN
    RAISE EXCEPTION 'اكتب سببًا واضحًا لجلسة الدعم';
  END IF;
  IF _duration_minutes NOT BETWEEN 5 AND 60 THEN
    RAISE EXCEPTION 'مدة جلسة الدعم يجب أن تكون بين 5 و60 دقيقة';
  END IF;

  SELECT name INTO v_tenant_name FROM public.tenants WHERE id = _tenant_id;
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
  INSERT INTO public.platform_support_sessions
    (tenant_id, actor_id, reason, access_mode, expires_at)
  VALUES (_tenant_id, v_actor, trim(_reason), 'operational', v_expires_at)
  RETURNING id INTO v_session_id;

  INSERT INTO public.audit_logs
    (tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  VALUES (
    NULL, v_actor, 'support_session.started', 'support_session', v_session_id,
    'بدأت جلسة تشغيل إداري للمنشأة: ' || v_tenant_name,
    jsonb_build_object(
      'tenant_id', _tenant_id, 'reason', trim(_reason),
      'access_mode', 'operational', 'expires_at', v_expires_at
    )
  );
  RETURN v_session_id;
END;
$function$;

-- Scoped, additive policy: no access outside the active session's tenant.
DO $policy$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN pg_tables t ON t.schemaname=c.table_schema AND t.tablename=c.table_name
    WHERE c.table_schema='public'
      AND c.column_name='tenant_id'
      AND c.table_name NOT IN (
        'audit_logs','platform_billing_records','platform_support_sessions',
        'subscription_history','subscriptions'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS platform_admin_operational_support ON public.%I', r.table_name);
    EXECUTE format(
      'CREATE POLICY platform_admin_operational_support ON public.%I
       FOR ALL TO authenticated
       USING (public.platform_admin_has_operational_support_session(tenant_id))
       WITH CHECK (public.platform_admin_has_operational_support_session(tenant_id))',
      r.table_name
    );
  END LOOP;
END;
$policy$;

REVOKE ALL ON FUNCTION public.platform_admin_has_support_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_has_support_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_has_operational_support_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_has_operational_support_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_start_support_session(uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_start_support_session(uuid,text,integer) TO authenticated;
