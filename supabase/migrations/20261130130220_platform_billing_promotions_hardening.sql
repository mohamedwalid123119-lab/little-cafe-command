-- Harden platform feature and promotion upserts, and apply coupon discounts atomically to platform invoices.
ALTER TABLE public.platform_billing_records
  ADD COLUMN IF NOT EXISTS subtotal_egp numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount_egp numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS promotion_id uuid REFERENCES public.platform_promotions(id) ON DELETE SET NULL;

UPDATE public.platform_billing_records SET subtotal_egp = amount_egp
WHERE subtotal_egp = 0 AND amount_egp > 0;

ALTER TABLE public.platform_billing_records
  DROP CONSTRAINT IF EXISTS platform_billing_records_discount_amount_egp_check,
  ADD CONSTRAINT platform_billing_records_discount_amount_egp_check
  CHECK (discount_amount_egp >= 0 AND discount_amount_egp <= subtotal_egp);

CREATE INDEX IF NOT EXISTS platform_billing_records_subscription_id_idx ON public.platform_billing_records(subscription_id);
CREATE INDEX IF NOT EXISTS platform_billing_records_created_by_idx ON public.platform_billing_records(created_by);
CREATE INDEX IF NOT EXISTS platform_billing_records_promotion_id_idx ON public.platform_billing_records(promotion_id);
CREATE INDEX IF NOT EXISTS platform_promotions_plan_id_idx ON public.platform_promotions(plan_id);
CREATE INDEX IF NOT EXISTS platform_promotions_created_by_idx ON public.platform_promotions(created_by);

DROP POLICY IF EXISTS platform_admin_read_feature_catalog ON public.platform_feature_catalog;
CREATE POLICY platform_admin_read_feature_catalog ON public.platform_feature_catalog FOR SELECT TO authenticated
USING (public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role));
DROP POLICY IF EXISTS platform_admin_read_promotions ON public.platform_promotions;
CREATE POLICY platform_admin_read_promotions ON public.platform_promotions FOR SELECT TO authenticated
USING (public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role));
DROP POLICY IF EXISTS platform_admin_read_billing_records ON public.platform_billing_records;
CREATE POLICY platform_admin_read_billing_records ON public.platform_billing_records FOR SELECT TO authenticated
USING (public.has_role((SELECT auth.uid()), 'platform_admin'::public.app_role));

CREATE OR REPLACE FUNCTION public.platform_admin_upsert_feature(
  _feature_id uuid, _feature_key text, _label_ar text, _description text,
  _category text, _is_active boolean, _sort_order integer
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_actor uuid := auth.uid(); v_id uuid; v_before jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح' USING errcode='42501';
  END IF;
  IF coalesce(length(trim(_feature_key)),0)<2 OR trim(_feature_key)!~'^[a-z][a-z0-9_]{1,63}$'
    OR coalesce(length(trim(_label_ar)),0) NOT BETWEEN 2 AND 100
    OR coalesce(length(trim(_category)),0) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'بيانات الميزة غير صالحة';
  END IF;
  IF _feature_id IS NULL THEN
    INSERT INTO public.platform_feature_catalog(feature_key,label_ar,description,category,is_active,sort_order,updated_at)
    VALUES(trim(_feature_key),trim(_label_ar),nullif(trim(_description),''),trim(_category),coalesce(_is_active,true),coalesce(_sort_order,0),now())
    RETURNING id INTO v_id;
  ELSE
    SELECT to_jsonb(f) INTO v_before FROM public.platform_feature_catalog f WHERE f.id=_feature_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الميزة غير موجودة'; END IF;
    UPDATE public.platform_feature_catalog SET feature_key=trim(_feature_key),label_ar=trim(_label_ar),
      description=nullif(trim(_description),''),category=trim(_category),is_active=coalesce(_is_active,true),
      sort_order=coalesce(_sort_order,0),updated_at=now() WHERE id=_feature_id RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  VALUES(NULL,v_actor,CASE WHEN _feature_id IS NULL THEN 'feature.created' ELSE 'feature.updated' END,'platform_feature',v_id,
    'تحديث كتالوج ميزات المنصة',jsonb_build_object('before',v_before,'after',(SELECT to_jsonb(f) FROM public.platform_feature_catalog f WHERE f.id=v_id)));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.platform_admin_upsert_promotion(
  _promotion_id uuid, _code text, _name text, _description text,
  _discount_type text, _discount_value numeric, _starts_at timestamptz,
  _ends_at timestamptz, _max_redemptions integer, _plan_id uuid, _is_active boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_actor uuid := auth.uid(); v_id uuid; v_before jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح' USING errcode='42501';
  END IF;
  IF coalesce(length(trim(_code)),0) NOT BETWEEN 3 AND 40 OR coalesce(length(trim(_name)),0) NOT BETWEEN 2 AND 120
    OR _discount_type NOT IN ('percent','fixed') OR _discount_value IS NULL OR _discount_value<=0
    OR (_discount_type='percent' AND _discount_value>100)
    OR (_starts_at IS NOT NULL AND _ends_at IS NOT NULL AND _ends_at<=_starts_at)
    OR (_max_redemptions IS NOT NULL AND _max_redemptions<=0)
    OR (_plan_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.subscription_plans WHERE id=_plan_id)) THEN
    RAISE EXCEPTION 'بيانات العرض غير صالحة';
  END IF;
  IF _promotion_id IS NULL THEN
    INSERT INTO public.platform_promotions(code,name,description,discount_type,discount_value,starts_at,ends_at,max_redemptions,plan_id,is_active,created_by,updated_at)
    VALUES(upper(trim(_code)),trim(_name),nullif(trim(_description),''),_discount_type,_discount_value,_starts_at,_ends_at,_max_redemptions,_plan_id,coalesce(_is_active,true),v_actor,now())
    RETURNING id INTO v_id;
  ELSE
    SELECT to_jsonb(p) INTO v_before FROM public.platform_promotions p WHERE p.id=_promotion_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'العرض غير موجود'; END IF;
    UPDATE public.platform_promotions SET code=upper(trim(_code)),name=trim(_name),description=nullif(trim(_description),''),
      discount_type=_discount_type,discount_value=_discount_value,starts_at=_starts_at,ends_at=_ends_at,
      max_redemptions=_max_redemptions,plan_id=_plan_id,is_active=coalesce(_is_active,true),updated_at=now()
    WHERE id=_promotion_id RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  VALUES(NULL,v_actor,CASE WHEN _promotion_id IS NULL THEN 'promotion.created' ELSE 'promotion.updated' END,'platform_promotion',v_id,
    'إنشاء أو تعديل عرض ترويجي',jsonb_build_object('before',v_before,'after',(SELECT to_jsonb(p) FROM public.platform_promotions p WHERE p.id=v_id)));
  RETURN v_id;
END $$;

DROP FUNCTION IF EXISTS public.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz);
CREATE FUNCTION public.platform_admin_record_billing(
  _record_id uuid, _tenant_id uuid, _subscription_id uuid, _amount_egp numeric,
  _status text, _payment_method text, _reference text, _description text,
  _period_start timestamptz, _period_end timestamptz, _due_at timestamptz, _promotion_code text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_id uuid; v_number text; v_before jsonb;
  v_promo public.platform_promotions%rowtype; v_existing public.platform_billing_records%rowtype;
  v_discount numeric(12,2):=0; v_net numeric(12,2); v_promo_id uuid:=NULL;
  v_paid_at timestamptz; v_subscription_plan uuid;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor,'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح' USING errcode='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=_tenant_id) THEN RAISE EXCEPTION 'الكافيه غير موجود'; END IF;
  IF _amount_egp IS NULL OR _amount_egp<0 OR _status NOT IN ('pending','paid','void','refunded')
    OR (_payment_method IS NOT NULL AND _payment_method NOT IN ('cash','bank_transfer','wallet','card','other'))
    OR (_period_start IS NOT NULL AND _period_end IS NOT NULL AND _period_end<=_period_start) THEN
    RAISE EXCEPTION 'بيانات الفاتورة غير صالحة';
  END IF;
  IF _subscription_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.subscriptions WHERE id=_subscription_id AND tenant_id=_tenant_id) THEN
    RAISE EXCEPTION 'الاشتراك لا يتبع الكافيه المحدد';
  END IF;
  IF _record_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.platform_billing_records WHERE id=_record_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'سجل الفاتورة غير موجود'; END IF;
    IF nullif(trim(_promotion_code),'') IS NOT NULL THEN RAISE EXCEPTION 'لا يمكن تغيير كود الخصم بعد إصدار الفاتورة'; END IF;
    v_before:=to_jsonb(v_existing);
    v_discount:=least(coalesce(v_existing.discount_amount_egp,0),_amount_egp);
    v_promo_id:=v_existing.promotion_id;
  ELSIF nullif(trim(_promotion_code),'') IS NOT NULL THEN
    SELECT * INTO v_promo FROM public.platform_promotions p WHERE p.code=upper(trim(_promotion_code)) AND p.is_active
      AND (p.starts_at IS NULL OR p.starts_at<=now()) AND (p.ends_at IS NULL OR p.ends_at>now()) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'كود الخصم غير موجود أو غير نشط أو خارج مدة العرض'; END IF;
    IF v_promo.max_redemptions IS NOT NULL AND v_promo.redemption_count>=v_promo.max_redemptions THEN
      RAISE EXCEPTION 'تم استنفاد عدد مرات استخدام هذا الكود';
    END IF;
    IF v_promo.plan_id IS NOT NULL THEN
      SELECT plan_id INTO v_subscription_plan FROM public.subscriptions WHERE id=_subscription_id AND tenant_id=_tenant_id;
      IF v_subscription_plan IS DISTINCT FROM v_promo.plan_id THEN RAISE EXCEPTION 'هذا الكود مخصص لباقة مختلفة'; END IF;
    END IF;
    v_discount:=CASE WHEN v_promo.discount_type='percent' THEN round((_amount_egp*v_promo.discount_value/100)::numeric,2)
      ELSE least(_amount_egp,v_promo.discount_value) END;
    v_promo_id:=v_promo.id;
    UPDATE public.platform_promotions SET redemption_count=redemption_count+1,updated_at=now() WHERE id=v_promo.id;
  END IF;
  v_net:=greatest(_amount_egp-v_discount,0);
  v_number:='CAFE-'||to_char(now() AT TIME ZONE 'UTC','YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  v_paid_at:=CASE WHEN _status='paid' THEN now() ELSE NULL END;
  IF _record_id IS NULL THEN
    INSERT INTO public.platform_billing_records(invoice_number,tenant_id,subscription_id,subtotal_egp,discount_amount_egp,promotion_id,amount_egp,status,payment_method,reference,description,period_start,period_end,due_at,paid_at,created_by)
    VALUES(v_number,_tenant_id,_subscription_id,_amount_egp,v_discount,v_promo_id,v_net,_status,_payment_method,nullif(trim(_reference),''),nullif(trim(_description),''),_period_start,_period_end,_due_at,v_paid_at,v_actor)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.platform_billing_records SET tenant_id=_tenant_id,subscription_id=_subscription_id,subtotal_egp=_amount_egp,
      discount_amount_egp=v_discount,promotion_id=v_promo_id,amount_egp=v_net,status=_status,payment_method=_payment_method,
      reference=nullif(trim(_reference),''),description=nullif(trim(_description),''),period_start=_period_start,period_end=_period_end,
      due_at=_due_at,paid_at=CASE WHEN _status='paid' THEN coalesce(paid_at,now()) ELSE NULL END,updated_at=now()
    WHERE id=_record_id RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  VALUES(NULL,v_actor,CASE WHEN _record_id IS NULL THEN 'billing_record.created' ELSE 'billing_record.updated' END,'platform_billing_record',v_id,
    'تسجيل أو تعديل فاتورة اشتراك',jsonb_build_object('before',v_before,'after',(SELECT to_jsonb(b) FROM public.platform_billing_records b WHERE b.id=v_id)));
  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION public.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.platform_admin_upsert_promotion(uuid,text,text,text,text,numeric,timestamptz,timestamptz,integer,uuid,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_upsert_promotion(uuid,text,text,text,text,numeric,timestamptz,timestamptz,integer,uuid,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz,text) TO authenticated;
