-- Ensure supplier replacement stock enters the same FIFO ledger as other receipts.
-- Without a cost layer, the balance increases but subsequent sales cannot consume it.

CREATE OR REPLACE FUNCTION public.create_inventory_cost_layer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.quantity > 0
     AND NEW.movement_type IN (
       'purchase',
       'transfer_in',
       'adjustment',
       'supplier_exchange'
     )
     AND COALESCE(NEW.notes, '') NOT LIKE 'إرجاع مخزون لإلغاء طلب%' THEN
    INSERT INTO public.inventory_cost_layers (
      tenant_id,
      branch_id,
      ingredient_id,
      source_movement_id,
      received_at,
      original_quantity,
      remaining_quantity,
      unit_cost
    )
    VALUES (
      NEW.tenant_id,
      NEW.branch_id,
      NEW.ingredient_id,
      NEW.id,
      NEW.created_at,
      NEW.quantity,
      NEW.quantity,
      NEW.unit_cost
    );
  END IF;

  RETURN NEW;
END;
$function$;

-- This function is only invoked by its existing trigger, not through PostgREST.
REVOKE ALL ON FUNCTION public.create_inventory_cost_layer()
FROM PUBLIC, anon, authenticated;
