-- Technical feature keys are referenced by plan entitlements and runtime checks; only labels remain editable.
CREATE OR REPLACE FUNCTION private.platform_admin_upsert_feature(
  _feature_id uuid, _feature_key text, _label_ar text, _description text,
  _category text, _is_active boolean, _sort_order integer
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_actor uuid:=auth.uid(); v_id uuid; v_before jsonb; v_existing_key text;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor,'platform_admin'::public.app_role) THEN RAISE EXCEPTION 'غير مصرح' USING errcode='42501'; END IF;
  IF coalesce(length(trim(_feature_key)),0)<2 OR trim(_feature_key)!~'^[a-z][a-z0-9_]{1,63}$'
    OR coalesce(length(trim(_label_ar)),0) NOT BETWEEN 2 AND 100
    OR coalesce(length(trim(_category)),0) NOT BETWEEN 2 AND 60 THEN RAISE EXCEPTION 'بيانات الميزة غير صالحة'; END IF;
  IF _feature_id IS NULL THEN
    INSERT INTO public.platform_feature_catalog(feature_key,label_ar,description,category,is_active,sort_order,updated_at)
    VALUES(trim(_feature_key),trim(_label_ar),nullif(trim(_description),''),trim(_category),coalesce(_is_active,true),coalesce(_sort_order,0),now())
    RETURNING id INTO v_id;
  ELSE
    SELECT to_jsonb(f),f.feature_key INTO v_before,v_existing_key FROM public.platform_feature_catalog f WHERE f.id=_feature_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الميزة غير موجودة'; END IF;
    IF trim(_feature_key)<>v_existing_key THEN RAISE EXCEPTION 'المفتاح التقني ثابت بعد الإنشاء؛ غيّر الاسم الظاهر فقط'; END IF;
    UPDATE public.platform_feature_catalog SET label_ar=trim(_label_ar),description=nullif(trim(_description),''),
      category=trim(_category),is_active=coalesce(_is_active,true),sort_order=coalesce(_sort_order,0),updated_at=now()
    WHERE id=_feature_id RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  VALUES(NULL,v_actor,CASE WHEN _feature_id IS NULL THEN 'feature.created' ELSE 'feature.updated' END,'platform_feature',v_id,
    'تحديث كتالوج ميزات المنصة',jsonb_build_object('before',v_before,'after',(SELECT to_jsonb(f) FROM public.platform_feature_catalog f WHERE f.id=v_id)));
  RETURN v_id;
END $$;
