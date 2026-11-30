CREATE OR REPLACE FUNCTION private.platform_admin_list_tenants(
  _page integer DEFAULT 1,_page_size integer DEFAULT 50,_search text DEFAULT NULL,_status text DEFAULT 'all'
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_page integer:=greatest(coalesce(_page,1),1);
  v_size integer:=least(greatest(coalesce(_page_size,50),1),100);
  v_search text:=nullif(trim(_search),''); v_status text:=coalesce(nullif(trim(_status),''),'all'); v_result jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor,'platform_admin'::public.app_role) THEN RAISE EXCEPTION 'غير مصرح' USING errcode='42501'; END IF;
  WITH filtered AS (
    SELECT t.* FROM public.tenants t
    WHERE (v_status='all' OR t.status::text=v_status)
      AND (v_search IS NULL OR t.name ILIKE '%'||v_search||'%' OR coalesce(t.phone,'') ILIKE '%'||v_search||'%'
        OR coalesce(t.city,'') ILIKE '%'||v_search||'%' OR t.id::text ILIKE '%'||v_search||'%')
  ), page_rows AS (
    SELECT f.*,
      (SELECT min(s.created_at) FROM public.subscriptions s WHERE s.tenant_id=f.id) first_subscription_at,
      latest.id latest_subscription_id,latest.status latest_subscription_status,
      latest.current_period_start latest_period_start,latest.current_period_end latest_period_end,
      latest.trial_ends_at latest_trial_ends_at,latest.created_at latest_subscription_created_at,
      latest.plan_name latest_plan_name
    FROM filtered f
    LEFT JOIN LATERAL (
      SELECT s.id,s.status,s.current_period_start,s.current_period_end,s.trial_ends_at,s.created_at,p.name_ar plan_name
      FROM public.subscriptions s LEFT JOIN public.subscription_plans p ON p.id=s.plan_id
      WHERE s.tenant_id=f.id ORDER BY s.created_at DESC LIMIT 1
    ) latest ON true
    ORDER BY f.created_at DESC
    LIMIT v_size OFFSET ((v_page-1)*v_size)
  )
  SELECT jsonb_build_object(
    'page',v_page,'page_size',v_size,'total_count',(SELECT count(*) FROM filtered),
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',p.id,'name',p.name,'phone',p.phone,'city',p.city,'status',p.status,
      'created_at',p.created_at,'admin_suspension_reason',p.admin_suspension_reason,
      'first_subscription_at',p.first_subscription_at,
      'latest_subscription',CASE WHEN p.latest_subscription_id IS NULL THEN NULL ELSE jsonb_build_object(
        'id',p.latest_subscription_id,'status',p.latest_subscription_status,
        'current_period_start',p.latest_period_start,'current_period_end',p.latest_period_end,
        'trial_ends_at',p.latest_trial_ends_at,'created_at',p.latest_subscription_created_at,'plan_name',p.latest_plan_name
      ) END
    ) ORDER BY p.created_at DESC) FROM page_rows p),'[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END $$;

CREATE FUNCTION public.platform_admin_list_tenants(
  _page integer DEFAULT 1,_page_size integer DEFAULT 50,_search text DEFAULT NULL,_status text DEFAULT 'all'
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT private.platform_admin_list_tenants(_page,_page_size,_search,_status) $$;
REVOKE ALL ON FUNCTION private.platform_admin_list_tenants(integer,integer,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.platform_admin_list_tenants(integer,integer,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_list_tenants(integer,integer,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_list_tenants(integer,integer,text,text) TO authenticated;
