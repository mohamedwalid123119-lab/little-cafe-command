-- Aggregate financial metrics in PostgreSQL so the summary remains accurate beyond the latest page of ledger rows.
CREATE OR REPLACE FUNCTION private.platform_admin_financial_summary(
  _from timestamptz DEFAULT NULL,_to timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_from timestamptz:=coalesce(_from,'-infinity'::timestamptz);
  v_to timestamptz:=coalesce(_to,'infinity'::timestamptz);
  v_collected numeric(14,2); v_due numeric(14,2); v_overdue numeric(14,2);
  v_refunded numeric(14,2); v_expenses numeric(14,2); v_invoice_count bigint; v_expense_count bigint;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor,'platform_admin'::public.app_role) THEN RAISE EXCEPTION 'غير مصرح' USING errcode='42501'; END IF;
  IF v_from>=v_to THEN RAISE EXCEPTION 'الفترة المالية غير صالحة'; END IF;
  SELECT coalesce(sum(amount_egp) FILTER(WHERE status='paid'),0),
    coalesce(sum(amount_egp) FILTER(WHERE status='pending'),0),
    coalesce(sum(amount_egp) FILTER(WHERE status='pending' AND due_at IS NOT NULL AND due_at<now()),0),
    coalesce(sum(amount_egp) FILTER(WHERE status='refunded'),0),count(*)
  INTO v_collected,v_due,v_overdue,v_refunded,v_invoice_count
  FROM public.platform_billing_records WHERE created_at>=v_from AND created_at<v_to;
  SELECT coalesce(sum(amount_egp),0),count(*) INTO v_expenses,v_expense_count
  FROM public.platform_expenses WHERE expense_date>=v_from::date AND expense_date<=v_to::date;
  RETURN jsonb_build_object(
    'collected',v_collected,'outstanding',v_due,'overdue',v_overdue,'refunded',v_refunded,
    'expenses',v_expenses,'net_recorded',v_collected-v_expenses,
    'invoice_count',v_invoice_count,'expense_count',v_expense_count,
    'from',CASE WHEN isfinite(v_from) THEN v_from ELSE NULL END,
    'to',CASE WHEN isfinite(v_to) THEN v_to ELSE NULL END
  );
END $$;

CREATE FUNCTION public.platform_admin_financial_summary(_from timestamptz DEFAULT NULL,_to timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT private.platform_admin_financial_summary(_from,_to) $$;
REVOKE ALL ON FUNCTION private.platform_admin_financial_summary(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.platform_admin_financial_summary(timestamptz,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_financial_summary(timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_financial_summary(timestamptz,timestamptz) TO authenticated;
