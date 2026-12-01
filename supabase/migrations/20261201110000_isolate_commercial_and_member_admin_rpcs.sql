-- Move the remaining commercial mutation implementations behind private wrappers.
ALTER FUNCTION public.platform_admin_upsert_promotion(uuid,text,text,text,text,numeric,timestamptz,timestamptz,integer,uuid,boolean)
  SET SCHEMA private;
ALTER FUNCTION public.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz,text)
  SET SCHEMA private;

CREATE OR REPLACE FUNCTION public.platform_admin_upsert_feature(
  _feature_id uuid,_feature_key text,_label_ar text,_description text,_category text,_is_active boolean,_sort_order integer
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $function$ SELECT private.platform_admin_upsert_feature(_feature_id,_feature_key,_label_ar,_description,_category,_is_active,_sort_order) $function$;

CREATE OR REPLACE FUNCTION public.platform_admin_upsert_promotion(
  _promotion_id uuid,_code text,_name text,_description text,_discount_type text,_discount_value numeric,
  _starts_at timestamptz,_ends_at timestamptz,_max_redemptions integer,_plan_id uuid,_is_active boolean
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $function$ SELECT private.platform_admin_upsert_promotion(_promotion_id,_code,_name,_description,_discount_type,_discount_value,_starts_at,_ends_at,_max_redemptions,_plan_id,_is_active) $function$;

CREATE OR REPLACE FUNCTION public.platform_admin_record_billing(
  _record_id uuid,_tenant_id uuid,_subscription_id uuid,_amount_egp numeric,_status text,_payment_method text,
  _reference text,_description text,_period_start timestamptz,_period_end timestamptz,_due_at timestamptz,_promotion_code text DEFAULT NULL
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $function$ SELECT private.platform_admin_record_billing(_record_id,_tenant_id,_subscription_id,_amount_egp,_status,_payment_method,_reference,_description,_period_start,_period_end,_due_at,_promotion_code) $function$;

ALTER FUNCTION public.platform_admin_list_tenant_members(uuid)
  SECURITY DEFINER SET search_path='';
ALTER FUNCTION public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text)
  SECURITY DEFINER SET search_path='';

REVOKE ALL ON FUNCTION private.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.platform_admin_upsert_promotion(uuid,text,text,text,text,numeric,timestamptz,timestamptz,integer,uuid,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.platform_admin_list_tenant_members(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text) FROM PUBLIC,anon,authenticated;
REVOKE USAGE ON SCHEMA private FROM anon,authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.platform_admin_upsert_promotion(uuid,text,text,text,text,numeric,timestamptz,timestamptz,integer,uuid,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.platform_admin_list_tenant_members(uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_upsert_promotion(uuid,text,text,text,text,numeric,timestamptz,timestamptz,integer,uuid,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_list_tenant_members(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text) TO authenticated;
