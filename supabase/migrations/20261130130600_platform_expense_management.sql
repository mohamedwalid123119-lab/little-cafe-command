-- Track platform operating expenses so the financial center can calculate recorded net operating results.
CREATE TABLE IF NOT EXISTS public.platform_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_date date NOT NULL DEFAULT current_date,
  category text NOT NULL CHECK (char_length(trim(category)) BETWEEN 2 AND 80),
  description text NOT NULL CHECK (char_length(trim(description)) BETWEEN 2 AND 240),
  vendor text,
  amount_egp numeric(12,2) NOT NULL CHECK (amount_egp > 0),
  payment_method text CHECK (payment_method IS NULL OR payment_method IN ('cash','bank_transfer','wallet','card','other')),
  reference text,
  is_recurring boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_expenses_date_idx ON public.platform_expenses(expense_date DESC);
CREATE INDEX IF NOT EXISTS platform_expenses_category_date_idx ON public.platform_expenses(category,expense_date DESC);
CREATE INDEX IF NOT EXISTS platform_expenses_created_by_idx ON public.platform_expenses(created_by);
ALTER TABLE public.platform_expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_admin_read_expenses ON public.platform_expenses;
CREATE POLICY platform_admin_read_expenses ON public.platform_expenses FOR SELECT TO authenticated
USING (public.has_role((SELECT auth.uid()),'platform_admin'::public.app_role));
REVOKE ALL ON public.platform_expenses FROM anon,authenticated;
GRANT SELECT ON public.platform_expenses TO authenticated;

CREATE OR REPLACE FUNCTION private.platform_admin_upsert_expense(
  _expense_id uuid,_expense_date date,_category text,_description text,_vendor text,
  _amount_egp numeric,_payment_method text,_reference text,_is_recurring boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_actor uuid:=auth.uid(); v_id uuid; v_before jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor,'platform_admin'::public.app_role) THEN RAISE EXCEPTION 'غير مصرح' USING errcode='42501'; END IF;
  IF _expense_date IS NULL OR coalesce(length(trim(_category)),0) NOT BETWEEN 2 AND 80
    OR coalesce(length(trim(_description)),0) NOT BETWEEN 2 AND 240
    OR _amount_egp IS NULL OR _amount_egp<=0
    OR (_payment_method IS NOT NULL AND _payment_method NOT IN ('cash','bank_transfer','wallet','card','other')) THEN
    RAISE EXCEPTION 'بيانات المصروف غير صالحة';
  END IF;
  IF _expense_id IS NULL THEN
    INSERT INTO public.platform_expenses(expense_date,category,description,vendor,amount_egp,payment_method,reference,is_recurring,created_by)
    VALUES(_expense_date,trim(_category),trim(_description),nullif(trim(_vendor),''),_amount_egp,_payment_method,nullif(trim(_reference),''),coalesce(_is_recurring,false),v_actor)
    RETURNING id INTO v_id;
  ELSE
    SELECT to_jsonb(e) INTO v_before FROM public.platform_expenses e WHERE e.id=_expense_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'المصروف غير موجود'; END IF;
    UPDATE public.platform_expenses SET expense_date=_expense_date,category=trim(_category),description=trim(_description),
      vendor=nullif(trim(_vendor),''),amount_egp=_amount_egp,payment_method=_payment_method,
      reference=nullif(trim(_reference),''),is_recurring=coalesce(_is_recurring,false),updated_at=now()
    WHERE id=_expense_id RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  VALUES(NULL,v_actor,CASE WHEN _expense_id IS NULL THEN 'platform_expense.created' ELSE 'platform_expense.updated' END,
    'platform_expense',v_id,'تسجيل أو تعديل مصروف للمنصة',
    jsonb_build_object('before',v_before,'after',(SELECT to_jsonb(e) FROM public.platform_expenses e WHERE e.id=v_id)));
  RETURN v_id;
END $$;

CREATE FUNCTION public.platform_admin_upsert_expense(
  _expense_id uuid,_expense_date date,_category text,_description text,_vendor text,
  _amount_egp numeric,_payment_method text,_reference text,_is_recurring boolean
) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT private.platform_admin_upsert_expense(_expense_id,_expense_date,_category,_description,_vendor,_amount_egp,_payment_method,_reference,_is_recurring) $$;
REVOKE ALL ON FUNCTION private.platform_admin_upsert_expense(uuid,date,text,text,text,numeric,text,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.platform_admin_upsert_expense(uuid,date,text,text,text,numeric,text,text,boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_upsert_expense(uuid,date,text,text,text,numeric,text,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_upsert_expense(uuid,date,text,text,text,numeric,text,text,boolean) TO authenticated;
