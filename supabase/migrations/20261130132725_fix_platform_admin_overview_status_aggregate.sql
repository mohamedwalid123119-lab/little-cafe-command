-- Correct enum array typing in latest-subscription status aggregation.
CREATE OR REPLACE FUNCTION private.platform_admin_overview_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_actor uuid:=auth.uid(); v_total bigint; v_active bigint; v_trial bigint; v_attention bigint; v_new bigint; v_plans bigint;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor,'platform_admin'::public.app_role) THEN RAISE EXCEPTION 'غير مصرح' USING errcode='42501'; END IF;
  SELECT count(*),count(*) FILTER(WHERE status='active'::public.tenant_status),
    count(*) FILTER(WHERE created_at>=date_trunc('month',now()))
  INTO v_total,v_active,v_new FROM public.tenants;
  WITH latest AS (
    SELECT DISTINCT ON (tenant_id) tenant_id,status FROM public.subscriptions ORDER BY tenant_id,created_at DESC
  )
  SELECT count(*) FILTER(WHERE status='trialing'::public.subscription_status),
    count(*) FILTER(WHERE status=ANY(ARRAY['past_due','paused','suspended','expired']::public.subscription_status[]))
  INTO v_trial,v_attention FROM latest;
  SELECT count(*) INTO v_plans FROM public.subscription_plans WHERE is_active;
  RETURN jsonb_build_object('total',v_total,'active',v_active,'trial',v_trial,'attention',v_attention,'new_this_month',v_new,'active_plans',v_plans);
END $$;

CREATE FUNCTION public.platform_admin_overview_summary()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT private.platform_admin_overview_summary() $$;
REVOKE ALL ON FUNCTION private.platform_admin_overview_summary() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.platform_admin_overview_summary() TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_overview_summary() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_overview_summary() TO authenticated;
