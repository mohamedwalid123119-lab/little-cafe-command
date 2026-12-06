-- Repair purchase cancellation, invoice discount costing, and platform member RPC wrappers.
-- The received invoice remains immutable; only the explicit received -> cancelled
-- transition is allowed through the legacy status guard.

CREATE OR REPLACE FUNCTION public.purchase_status_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF OLD.status <> 'draft' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (OLD.status = 'received' AND NEW.status = 'cancelled') THEN
      RAISE EXCEPTION 'لا يمكن تعديل فاتورة شراء بعد استلامها أو إلغائها';
    END IF;

    IF NEW.total_amount IS DISTINCT FROM OLD.total_amount
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
      RAISE EXCEPTION 'لا يمكن تعديل بيانات فاتورة الشراء بعد استلامها';
    END IF;
  END IF;

  IF NEW.status = 'received' AND OLD.status = 'draft' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.purchase_items WHERE purchase_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'لا يمكن استلام فاتورة بدون أصناف';
    END IF;
    NEW.received_at := COALESCE(NEW.received_at, now());
  END IF;

  RETURN NEW;
END;
$function$;

-- The public RPC wrappers intentionally expose only the two approved operations.
-- SECURITY DEFINER is required because authenticated users have no USAGE on the
-- private schema; each private implementation still verifies auth.uid()/platform role.
ALTER FUNCTION public.platform_admin_list_tenant_members(uuid)
  SECURITY DEFINER;
ALTER FUNCTION public.platform_admin_list_tenant_members(uuid)
  SET search_path = '';

ALTER FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) SECURITY DEFINER;
ALTER FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) SET search_path = '';

REVOKE ALL ON FUNCTION public.platform_admin_list_tenant_members(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_list_tenant_members(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) TO authenticated;

-- Apply invoice-level discounts proportionally to the effective unit cost posted
-- to the stock ledger. purchase_items retain the original supplier line price;
-- inventory movements, FIFO layers, weighted average and recipes use net cost.
CREATE OR REPLACE FUNCTION public.apply_purchase_invoice_discount_to_movement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_subtotal numeric(14,2);
  v_discount numeric(14,2);
  v_line_gross numeric(20,8);
  v_line_quantity numeric(20,6);
BEGIN
  IF NEW.movement_type <> 'purchase'
     OR NEW.quantity <= 0
     OR NEW.reference_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT
    p.subtotal_amount,
    p.discount_amount,
    SUM(CASE
      WHEN pi.purchase_total > 0 OR pi.line_total = 0 THEN pi.purchase_total
      ELSE pi.line_total
    END),
    SUM(pi.quantity)
  INTO v_subtotal, v_discount, v_line_gross, v_line_quantity
  FROM public.purchases p
  JOIN public.purchase_items pi
    ON pi.purchase_id = p.id
   AND pi.tenant_id = p.tenant_id
  WHERE p.id = NEW.reference_id
    AND p.tenant_id = NEW.tenant_id
    AND p.status = 'received'
    AND pi.ingredient_id = NEW.ingredient_id
  GROUP BY p.subtotal_amount, p.discount_amount;

  IF FOUND
     AND v_subtotal > 0
     AND v_discount > 0
     AND v_line_quantity > 0 THEN
    NEW.unit_cost := round(
      (v_line_gross * (v_subtotal - v_discount) / v_subtotal)
      / v_line_quantity,
      8
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_apply_purchase_invoice_discount_to_movement
  ON public.inventory_movements;
CREATE TRIGGER trg_apply_purchase_invoice_discount_to_movement
BEFORE INSERT ON public.inventory_movements
FOR EACH ROW
EXECUTE FUNCTION public.apply_purchase_invoice_discount_to_movement();

-- Correct already-received discounted invoices as well as future receipts.
-- Group by invoice + ingredient so duplicate invoice lines share one exact net cost.
WITH discounted_invoice_costs AS (
  SELECT
    p.id AS purchase_id,
    p.tenant_id,
    pi.ingredient_id,
    SUM(pi.quantity) AS quantity,
    SUM(CASE
      WHEN pi.purchase_total > 0 OR pi.line_total = 0 THEN pi.purchase_total
      ELSE pi.line_total
    END) AS gross_total,
    p.subtotal_amount,
    p.discount_amount
  FROM public.purchases p
  JOIN public.purchase_items pi
    ON pi.purchase_id = p.id
   AND pi.tenant_id = p.tenant_id
  WHERE p.status = 'received'
    AND p.discount_amount > 0
    AND p.subtotal_amount > 0
  GROUP BY p.id, p.tenant_id, pi.ingredient_id,
           p.subtotal_amount, p.discount_amount
),
corrected_movements AS (
  SELECT
    m.id,
    round(
      (c.gross_total * (c.subtotal_amount - c.discount_amount)
        / c.subtotal_amount) / NULLIF(c.quantity, 0),
      8
    ) AS net_unit_cost
  FROM public.inventory_movements m
  JOIN discounted_invoice_costs c
    ON c.purchase_id = m.reference_id
   AND c.tenant_id = m.tenant_id
   AND c.ingredient_id = m.ingredient_id
  WHERE m.movement_type = 'purchase'
    AND m.quantity > 0
)
UPDATE public.inventory_movements m
SET unit_cost = c.net_unit_cost
FROM corrected_movements c
WHERE m.id = c.id
  AND m.unit_cost IS DISTINCT FROM c.net_unit_cost;

UPDATE public.inventory_cost_layers l
SET unit_cost = m.unit_cost
FROM public.inventory_movements m
JOIN public.purchases p
  ON p.id = m.reference_id
 AND p.tenant_id = m.tenant_id
WHERE l.source_movement_id = m.id
  AND m.movement_type = 'purchase'
  AND p.status = 'received'
  AND p.discount_amount > 0;

UPDATE public.inventory_cost_allocations a
SET unit_cost = l.unit_cost
FROM public.inventory_cost_layers l
JOIN public.inventory_movements m
  ON m.id = l.source_movement_id
JOIN public.purchases p
  ON p.id = m.reference_id
 AND p.tenant_id = m.tenant_id
WHERE a.cost_layer_id = l.id
  AND m.movement_type = 'purchase'
  AND p.status = 'received'
  AND p.discount_amount > 0;

-- Reconcile the live moving-average cost to the corrected FIFO stock still held.
DO $discounted_cost_reconciliation$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT
      i.id,
      i.tenant_id,
      i.cost_per_base_unit AS old_cost,
      SUM(l.remaining_quantity * l.unit_cost)
        / NULLIF(SUM(l.remaining_quantity), 0) AS net_cost,
      SUM(l.remaining_quantity) AS remaining_quantity
    FROM public.ingredients i
    JOIN (
      SELECT DISTINCT p.tenant_id, pi.ingredient_id
      FROM public.purchases p
      JOIN public.purchase_items pi
        ON pi.purchase_id = p.id
       AND pi.tenant_id = p.tenant_id
      WHERE p.status = 'received'
        AND p.discount_amount > 0
    ) affected
      ON affected.tenant_id = i.tenant_id
     AND affected.ingredient_id = i.id
    JOIN public.inventory_cost_layers l
      ON l.ingredient_id = i.id
     AND l.tenant_id = i.tenant_id
     AND l.remaining_quantity > 0
    GROUP BY i.id, i.tenant_id, i.cost_per_base_unit
    HAVING SUM(l.remaining_quantity) > 0
  LOOP
    IF r.old_cost IS DISTINCT FROM r.net_cost THEN
      PERFORM set_config('cafeos.purchase_cost_write', 'on', true);
      UPDATE public.ingredients
      SET cost_per_base_unit = r.net_cost,
          has_received_purchase = true
      WHERE id = r.id AND tenant_id = r.tenant_id;
      PERFORM set_config('cafeos.purchase_cost_write', 'off', true);

      INSERT INTO public.ingredient_cost_history (
        tenant_id, ingredient_id,
        old_purchase_price, new_purchase_price,
        old_purchase_quantity, new_purchase_quantity,
        old_purchase_unit, new_purchase_unit,
        old_cost_per_base_unit, new_cost_per_base_unit, changed_by,
        source_type, purchase_unit_cost, received_quantity_base
      )
      SELECT
        r.tenant_id, r.id,
        i.purchase_price, i.purchase_price,
        i.purchase_quantity, i.purchase_quantity,
        i.purchase_unit, i.base_unit,
        r.old_cost, r.net_cost, auth.uid(),
        'purchase_discount_backfill', r.net_cost, r.remaining_quantity
      FROM public.ingredients i
      WHERE i.id = r.id AND i.tenant_id = r.tenant_id;
    END IF;
  END LOOP;
END;
$discounted_cost_reconciliation$;

REVOKE ALL ON FUNCTION public.apply_purchase_invoice_discount_to_movement()
  FROM PUBLIC, anon, authenticated;

-- The weighted-average trigger recalculates from remaining FIFO layers. When the
-- cancelled invoice was the only remaining layer, restore the pre-receipt cost
-- captured in ingredient_cost_history instead of leaving the cancelled cost behind.
CREATE OR REPLACE FUNCTION public.restore_cost_after_purchase_cancellation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_remaining_quantity numeric(20,6);
  v_remaining_value numeric(24,8);
  v_restored_cost numeric(20,8);
  v_ingredient public.ingredients%ROWTYPE;
BEGIN
  IF NEW.quantity >= 0
     OR COALESCE(NEW.notes, '') NOT LIKE 'عكس مخزون بسبب إلغاء فاتورة شراء%' THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(l.remaining_quantity), 0),
         COALESCE(SUM(l.remaining_quantity * l.unit_cost), 0)
  INTO v_remaining_quantity, v_remaining_value
  FROM public.inventory_cost_layers l
  WHERE l.tenant_id = NEW.tenant_id
    AND l.ingredient_id = NEW.ingredient_id
    AND l.remaining_quantity > 0;

  IF v_remaining_quantity > 0 THEN
    v_restored_cost := v_remaining_value / v_remaining_quantity;
  ELSE
    SELECT h.old_cost_per_base_unit
    INTO v_restored_cost
    FROM public.ingredient_cost_history h
    WHERE h.tenant_id = NEW.tenant_id
      AND h.ingredient_id = NEW.ingredient_id
      AND h.source_purchase_id = NEW.reference_id
      AND h.source_type = 'purchase_invoice'
    ORDER BY h.created_at, h.id
    LIMIT 1;
  END IF;

  IF v_restored_cost IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_ingredient
  FROM public.ingredients i
  WHERE i.id = NEW.ingredient_id
    AND i.tenant_id = NEW.tenant_id
  FOR UPDATE;

  IF NOT FOUND OR v_ingredient.cost_per_base_unit IS NOT DISTINCT FROM v_restored_cost THEN
    RETURN NEW;
  END IF;

  PERFORM set_config('cafeos.purchase_cost_write', 'on', true);
  UPDATE public.ingredients
  SET cost_per_base_unit = v_restored_cost,
      has_received_purchase = true
  WHERE id = NEW.ingredient_id
    AND tenant_id = NEW.tenant_id;
  PERFORM set_config('cafeos.purchase_cost_write', 'off', true);

  IF NOT EXISTS (
    SELECT 1
    FROM public.ingredient_cost_history h
    WHERE h.tenant_id = NEW.tenant_id
      AND h.ingredient_id = NEW.ingredient_id
      AND h.source_purchase_id = NEW.reference_id
      AND h.source_type = 'purchase_cancellation'
  ) THEN
    INSERT INTO public.ingredient_cost_history (
      tenant_id, ingredient_id,
      old_purchase_price, new_purchase_price,
      old_purchase_quantity, new_purchase_quantity,
      old_purchase_unit, new_purchase_unit,
      old_cost_per_base_unit, new_cost_per_base_unit, changed_by,
      source_type, source_purchase_id, purchase_unit_cost, received_quantity_base
    )
    VALUES (
      NEW.tenant_id, NEW.ingredient_id,
      v_ingredient.purchase_price, v_ingredient.purchase_price,
      v_ingredient.purchase_quantity, v_ingredient.purchase_quantity,
      v_ingredient.purchase_unit, v_ingredient.base_unit,
      v_ingredient.cost_per_base_unit, v_restored_cost, auth.uid(),
      'purchase_cancellation', NEW.reference_id, NEW.unit_cost, abs(NEW.quantity)
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_restore_cost_after_purchase_cancellation
  ON public.inventory_movements;
CREATE TRIGGER trg_restore_cost_after_purchase_cancellation
AFTER INSERT ON public.inventory_movements
FOR EACH ROW
EXECUTE FUNCTION public.restore_cost_after_purchase_cancellation();

REVOKE ALL ON FUNCTION public.restore_cost_after_purchase_cancellation()
  FROM PUBLIC, anon, authenticated;
