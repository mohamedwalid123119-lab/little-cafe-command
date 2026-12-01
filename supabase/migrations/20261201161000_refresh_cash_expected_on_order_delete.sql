-- Recompute expected drawer cash when an order is soft-deleted/restored.
DROP TRIGGER IF EXISTS trg_orders_refresh_cash_expected ON public.orders;
CREATE TRIGGER trg_orders_refresh_cash_expected
AFTER INSERT OR UPDATE OF status, payment_method, cash_session_id, total, deleted_at
ON public.orders
FOR EACH ROW
WHEN (NEW.cash_session_id IS NOT NULL)
EXECUTE FUNCTION public.refresh_cash_session_expected_balance();
