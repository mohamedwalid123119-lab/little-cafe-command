-- A purchase is paid in cash the moment it is recorded.
--
-- Why this is needed: the owner's rule is that every purchase is paid cash when
-- it is recorded and there is no supplier balance. The app still allowed an
-- invoice to sit unpaid with a remaining amount and a supplier-payment form, so
-- the books could show money owed that does not exist. This records the full
-- payment in the same step that receives the invoice, for every path, and the
-- screen no longer offers a partial payment.

CREATE OR REPLACE FUNCTION public.purchase_paid_in_cash()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
declare
  v_remaining numeric(14,2);
begin
  if NEW.status <> 'received' then
    return null;
  end if;

  -- Only on the step that receives the invoice, not on every later edit.
  if TG_OP = 'UPDATE' and OLD.status = 'received' then
    return null;
  end if;

  v_remaining := coalesce(NEW.total_amount, 0) - coalesce(NEW.paid_amount, 0);
  if v_remaining <= 0 then
    return null;
  end if;

  insert into public.purchase_payments (
    tenant_id, purchase_id, branch_id, amount, source_type, payment_method,
    cash_session_id, notes, created_by
  )
  values (
    NEW.tenant_id, NEW.id, NEW.branch_id, v_remaining, 'cafe_treasury', 'cash',
    null, 'دفع نقدي عند تسجيل الفاتورة', coalesce(auth.uid(), NEW.created_by)
  );

  return null;
end;
$function$;

REVOKE ALL ON FUNCTION public.purchase_paid_in_cash() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_purchase_paid_in_cash ON public.purchases;
CREATE TRIGGER trg_purchase_paid_in_cash
AFTER INSERT OR UPDATE OF status ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.purchase_paid_in_cash();
