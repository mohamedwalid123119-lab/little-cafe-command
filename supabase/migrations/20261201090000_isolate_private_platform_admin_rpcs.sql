-- Expose only public, guarded RPC wrappers. Keep implementation functions in private schema.
ALTER FUNCTION public.platform_admin_financial_summary(timestamptz,timestamptz)
  SECURITY DEFINER SET search_path = '';
ALTER FUNCTION public.platform_admin_list_audit_events(integer,integer,text,uuid)
  SECURITY DEFINER SET search_path = '';
ALTER FUNCTION public.platform_admin_list_subscriptions(integer,integer,text,text)
  SECURITY DEFINER SET search_path = '';
ALTER FUNCTION public.platform_admin_list_tenants(integer,integer,text,text)
  SECURITY DEFINER SET search_path = '';
ALTER FUNCTION public.platform_admin_overview_summary()
  SECURITY DEFINER SET search_path = '';
ALTER FUNCTION public.platform_admin_update_tenant_profile(uuid,text,text,text,text,text,text,numeric,numeric,boolean,text)
  SECURITY DEFINER SET search_path = '';
ALTER FUNCTION public.platform_admin_refresh_subscription_snapshot(uuid,text)
  SECURITY DEFINER SET search_path = '';
ALTER FUNCTION public.platform_admin_upsert_expense(uuid,date,text,text,text,numeric,text,text,boolean)
  SECURITY DEFINER SET search_path = '';

-- No RLS policy calls private functions directly (verified in pg_policies).
-- Public wrappers execute as their owner, so client roles need no private schema access.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='private'
      AND p.proname LIKE 'platform_admin_%'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.signature);
  END LOOP;
END $$;
REVOKE USAGE ON SCHEMA private FROM anon, authenticated;
