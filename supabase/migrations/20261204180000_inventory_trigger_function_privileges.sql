-- Trigger-only SECURITY DEFINER functions must not be callable through the Data API.
-- PostgreSQL checks EXECUTE when triggers are created; revoking direct invocation
-- does not prevent the already-installed triggers from firing.
REVOKE ALL ON FUNCTION public.purchase_item_total() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purchase_invoice_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purchase_after_receive() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_purchase_expense() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_negative_stock_before_sale() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_inventory_cost_layers() FROM PUBLIC, anon, authenticated;
