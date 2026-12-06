\set ON_ERROR_STOP on

INSERT INTO public.tenants (id, status)
VALUES ('10000000-0000-0000-0000-000000000001', 'active');
INSERT INTO public.branches (id, tenant_id)
VALUES ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.branches (id, tenant_id)
VALUES ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.suppliers (id, tenant_id, name)
VALUES ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Test Supplier');
INSERT INTO public.memberships (tenant_id, user_id, role, is_active)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000001',
  'owner',
  true
);
INSERT INTO public.ingredients (id, tenant_id, name, cost_per_base_unit)
VALUES
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Coffee Beans', 2.50),
  ('50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Milk', 0.08);
INSERT INTO public.cash_sessions (id, tenant_id, branch_id, status)
VALUES (
  '60000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  'open'
);

SELECT set_config('request.jwt.claim.sub', '40000000-0000-0000-0000-000000000001', false);

INSERT INTO public.purchases (
  id, tenant_id, branch_id, supplier_id, reference_number, status
)
VALUES (
  '70000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  'INV-001',
  'draft'
);

INSERT INTO public.purchase_items (
  tenant_id, purchase_id, ingredient_id, quantity, unit_cost
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000001',
  10,
  2.50
);

UPDATE public.purchases
SET status = 'received'
WHERE id = '70000000-0000-0000-0000-000000000001';

DO $$
BEGIN
  IF (SELECT total_amount FROM public.purchases WHERE id = '70000000-0000-0000-0000-000000000001') <> 25 THEN
    RAISE EXCEPTION 'Invoice total was not calculated from purchase items';
  END IF;
  IF (SELECT count(*) FROM public.inventory_movements WHERE reference_id = '70000000-0000-0000-0000-000000000001' AND movement_type = 'purchase' AND quantity = 10) <> 1 THEN
    RAISE EXCEPTION 'Saving the invoice did not post exactly one stock receipt';
  END IF;
  IF (SELECT amount FROM public.expenses WHERE purchase_id = '70000000-0000-0000-0000-000000000001') <> 25 THEN
    RAISE EXCEPTION 'Full invoice amount was not recorded in Expenses';
  END IF;
END $$;


-- Trigger functions are not directly callable through the Data API.
DO $trigger_privileges$
DECLARE
  v_function text;
BEGIN
  FOREACH v_function IN ARRAY ARRAY[
    'public.purchase_item_total()',
    'public.purchase_invoice_guard()',
    'public.purchase_after_receive()',
    'public.protect_purchase_expense()',
    'public.prevent_negative_stock_before_sale()',
    'public.consume_inventory_cost_layers()'
  ]
  LOOP
    IF has_function_privilege('anon', v_function, 'EXECUTE')
       OR has_function_privilege('authenticated', v_function, 'EXECUTE') THEN
      RAISE EXCEPTION 'Trigger function remains directly executable: %', v_function;
    END IF;
  END LOOP;
END
$trigger_privileges$;

-- Shared-warehouse regression: stock received at branch 1 is available to
-- sales at branch 2, and the negative-stock guard checks the cafe-wide pool.
INSERT INTO public.inventory_movements (
  tenant_id, branch_id, ingredient_id, movement_type,
  quantity, unit_cost, notes, created_by
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000002',
  'purchase', 10, 0.08, 'Shared warehouse receipt', auth.uid()
);

DO $shared_stock_guard$
BEGIN
  BEGIN
    INSERT INTO public.inventory_movements (
      tenant_id, branch_id, ingredient_id, movement_type,
      quantity, unit_cost, notes, created_by
    )
    VALUES (
      '10000000-0000-0000-0000-000000000001',
      '20000000-0000-0000-0000-000000000002',
      '50000000-0000-0000-0000-000000000002',
      'sale', -11, 0.08, 'Must be blocked across branches', auth.uid()
    );
    RAISE EXCEPTION 'Expected cafe-wide negative stock guard to reject sale';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Expected cafe-wide negative stock guard to reject sale' THEN
      RAISE;
    END IF;
  END;
END
$shared_stock_guard$;

INSERT INTO public.inventory_movements (
  tenant_id, branch_id, ingredient_id, movement_type,
  quantity, unit_cost, notes, created_by
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002',
  '50000000-0000-0000-0000-000000000002',
  'sale', -2, 0.08, 'Cross-branch sale from shared warehouse', auth.uid()
);

DO $shared_stock_assert$
BEGIN
  IF (SELECT quantity FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND branch_id = '20000000-0000-0000-0000-000000000001'
        AND ingredient_id = '50000000-0000-0000-0000-000000000002') <> 8
     OR
     (SELECT quantity FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND branch_id = '20000000-0000-0000-0000-000000000002'
        AND ingredient_id = '50000000-0000-0000-0000-000000000002') <> 8 THEN
    RAISE EXCEPTION 'Both branches must report the same cafe-wide inventory balance';
  END IF;
  IF (SELECT COALESCE(SUM(quantity), 0)
      FROM public.inventory_cost_allocations
      WHERE movement_id = (
        SELECT id FROM public.inventory_movements
        WHERE notes = 'Cross-branch sale from shared warehouse'
      )) <> 2 THEN
    RAISE EXCEPTION 'Cross-branch sale did not consume shared FIFO layers';
  END IF;
END
$shared_stock_assert$;

INSERT INTO public.purchase_payments (
  tenant_id, purchase_id, branch_id, amount, source_type, payment_method, cash_session_id
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  10,
  'cash_session',
  'cash',
  '60000000-0000-0000-0000-000000000001'
);

DO $$
BEGIN
  IF (SELECT paid_amount FROM public.purchases WHERE id = '70000000-0000-0000-0000-000000000001') <> 10 THEN
    RAISE EXCEPTION 'Purchase paid amount was not updated from payment ledger';
  END IF;
  IF (SELECT count(*) FROM public.cash_movements WHERE cash_session_id = '60000000-0000-0000-0000-000000000001' AND movement_type = 'withdrawal' AND amount = 10) <> 1 THEN
    RAISE EXCEPTION 'Cash shift withdrawal was not recorded for cash-session payment';
  END IF;
END $$;

UPDATE public.purchases
SET status = 'cancelled',
    cancellation_reason = 'Supplier invoice cancelled'
WHERE id = '70000000-0000-0000-0000-000000000001';

DO $$
BEGIN
  IF (SELECT supplier_credit_amount FROM public.purchases WHERE id = '70000000-0000-0000-0000-000000000001') <> 10 THEN
    RAISE EXCEPTION 'Paid amount was not preserved as supplier credit on cancellation';
  END IF;
  IF (SELECT count(*) FROM public.inventory_movements WHERE reference_id = '70000000-0000-0000-0000-000000000001' AND movement_type = 'adjustment' AND quantity = -10) <> 1 THEN
    RAISE EXCEPTION 'Invoice cancellation did not reverse the received stock';
  END IF;
  IF (SELECT sum(amount) FROM public.expenses WHERE tenant_id = '10000000-0000-0000-0000-000000000001') <> 0 THEN
    RAISE EXCEPTION 'Expense reversal did not offset the original invoice expense';
  END IF;
  IF (SELECT count(*) FROM public.expenses WHERE reversal_of IS NOT NULL) <> 1 THEN
    RAISE EXCEPTION 'Expense reversal audit record is missing';
  END IF;
END $$;

DO $$
BEGIN
  BEGIN
    INSERT INTO public.purchase_items (
      tenant_id, purchase_id, ingredient_id, quantity, unit_cost
    )
    VALUES (
      '10000000-0000-0000-0000-000000000001',
      '70000000-0000-0000-0000-000000000001',
      '50000000-0000-0000-0000-000000000001',
      1,
      2.50
    );
    RAISE EXCEPTION 'Expected the cancelled invoice to reject item edits';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Expected the cancelled invoice to reject item edits' THEN
      RAISE;
    END IF;
  END;
END $$;

-- A separate ingredient verifies that stocktaking and pending waste approvals
-- create auditable adjustments without touching the purchase being cancelled.
INSERT INTO public.inventory_movements (
  tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost, notes, created_by
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000002',
  'purchase',
  10,
  0.08,
  'Opening stock for stocktake test',
  auth.uid()
);

SELECT public.create_inventory_stocktake(
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000002',
  'Cycle count test'
) AS stocktake_id \gset

UPDATE public.inventory_stocktake_items
SET counted_quantity = 8
WHERE stocktake_id = :'stocktake_id';

SELECT public.submit_inventory_stocktake(:'stocktake_id');
SELECT public.review_inventory_stocktake(:'stocktake_id', true, 'Count verified');

DO $assert$
BEGIN
  IF (SELECT quantity FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND branch_id = '20000000-0000-0000-0000-000000000001'
        AND ingredient_id = '50000000-0000-0000-0000-000000000002') <> 8 THEN
    RAISE EXCEPTION 'Approved stocktake variance was not posted';
  END IF;
END $assert$;

INSERT INTO public.inventory_adjustment_requests (
  tenant_id, branch_id, ingredient_id, request_type, quantity, unit_cost, reason, created_by
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000002',
  'damage',
  1,
  0.08,
  'Damaged packaging test',
  auth.uid()
)
RETURNING id AS adjustment_request_id \gset

DO $assert$
BEGIN
  IF (SELECT quantity FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND branch_id = '20000000-0000-0000-0000-000000000001'
        AND ingredient_id = '50000000-0000-0000-0000-000000000002') <> 8 THEN
    RAISE EXCEPTION 'Pending waste request deducted stock before approval';
  END IF;
END $assert$;

SELECT public.review_inventory_adjustment_request(:'adjustment_request_id', true, 'Approved damage');

DO $assert$
BEGIN
  IF (SELECT quantity FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND branch_id = '20000000-0000-0000-0000-000000000001'
        AND ingredient_id = '50000000-0000-0000-0000-000000000002') <> 7 THEN
    RAISE EXCEPTION 'Approved waste request did not deduct stock';
  END IF;
END $assert$;

INSERT INTO public.supplier_returns (
  id, tenant_id, branch_id, supplier_id, operation_type, reason, created_by
)
VALUES (
  '80000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  'exchange',
  'Damaged milk packaging exchange',
  auth.uid()
);

INSERT INTO public.supplier_return_items (
  tenant_id, return_id, ingredient_id, item_type, quantity, unit_cost
)
VALUES
  (
    '10000000-0000-0000-0000-000000000001',
    '80000000-0000-0000-0000-000000000001',
    '50000000-0000-0000-0000-000000000002',
    'returned',
    1,
    0.08
  ),
  (
    '10000000-0000-0000-0000-000000000001',
    '80000000-0000-0000-0000-000000000001',
    '50000000-0000-0000-0000-000000000002',
    'replacement',
    2,
    0.09
  );

SELECT public.review_supplier_return('80000000-0000-0000-0000-000000000001', true, 'Exchange approved');

DO $assert$
BEGIN
  IF (SELECT amount_due_to_supplier FROM public.supplier_returns WHERE id = '80000000-0000-0000-0000-000000000001') <> 0.10 THEN
    RAISE EXCEPTION 'Supplier exchange price difference was not recorded';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.expenses
    WHERE supplier_return_id = '80000000-0000-0000-0000-000000000001'
      AND amount = -0.08
      AND reversal_of IS NULL
  ) THEN
    RAISE EXCEPTION 'Supplier return expense was not linked to its approved supplier return';
  END IF;
  IF (SELECT quantity FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND branch_id = '20000000-0000-0000-0000-000000000001'
        AND ingredient_id = '50000000-0000-0000-0000-000000000002') <> 8 THEN
    RAISE EXCEPTION 'Supplier exchange did not update stock for return and replacement quantities';
  END IF;
  IF (SELECT count(*) FROM public.inventory_movements
      WHERE reference_id = '80000000-0000-0000-0000-000000000001'
        AND movement_type IN ('supplier_return','supplier_exchange')) <> 2 THEN
    RAISE EXCEPTION 'Supplier return and replacement movements are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.inventory_cost_layers l
    JOIN public.inventory_movements m ON m.id = l.source_movement_id
    WHERE m.reference_id = '80000000-0000-0000-0000-000000000001'
      AND m.movement_type = 'supplier_exchange'
      AND l.original_quantity = 2
      AND l.remaining_quantity = 2
      AND l.unit_cost = 0.09
  ) THEN
    RAISE EXCEPTION 'Supplier replacement receipt did not create its FIFO cost layer';
  END IF;
END $assert$;

-- Consume the entire shared balance: this proves the replacement quantity
-- is actually available to FIFO, not merely visible in the stock balance.
INSERT INTO public.inventory_movements (
  tenant_id, branch_id, ingredient_id, movement_type,
  quantity, unit_cost, notes, created_by
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000002',
  'sale',
  -8,
  0,
  'FIFO sale after supplier exchange',
  auth.uid()
);

DO $assert$
BEGIN
  IF (SELECT COALESCE(SUM(quantity), 0)
      FROM public.inventory_cost_allocations
      WHERE movement_id = (
        SELECT id FROM public.inventory_movements
        WHERE notes = 'FIFO sale after supplier exchange'
        ORDER BY created_at DESC
        LIMIT 1
      )) <> 8 THEN
    RAISE EXCEPTION 'FIFO did not allocate the full sale quantity after supplier exchange';
  END IF;
  IF (SELECT quantity FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND branch_id = '20000000-0000-0000-0000-000000000001'
        AND ingredient_id = '50000000-0000-0000-0000-000000000002') <> 0 THEN
    RAISE EXCEPTION 'Stock balance is not zero after consuming the post-exchange balance';
  END IF;
END $assert$;



-- Weighted-average cost regression: the first actual invoice overrides the
-- 620 EGP/kg reference estimate (0.62 EGP/g), and the next invoice is averaged.
INSERT INTO public.ingredients (
  id, tenant_id, name, cost_per_base_unit,
  purchase_unit, purchase_quantity, purchase_price, base_unit
)
VALUES (
  '50000000-0000-0000-0000-000000000003',
  '10000000-0000-0000-0000-000000000001',
  'Coffee Reference Cost Regression',
  0.62, 'kg', 1, 620, 'g'
);

INSERT INTO public.purchases (
  id, tenant_id, branch_id, supplier_id, reference_number, status
)
VALUES (
  '70000000-0000-0000-0000-000000000003',
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  'WEIGHTED-001',
  'draft'
);

INSERT INTO public.purchase_items (
  tenant_id, purchase_id, ingredient_id, quantity, unit_cost
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000003',
  '50000000-0000-0000-0000-000000000003',
  1000,
  0.70
);

UPDATE public.purchases
SET status = 'received'
WHERE id = '70000000-0000-0000-0000-000000000003';

DO $weighted_first$
BEGIN
  IF (SELECT cost_per_base_unit FROM public.ingredients
      WHERE id = '50000000-0000-0000-0000-000000000003') <> 0.70 THEN
    RAISE EXCEPTION 'First received invoice did not override the reference cost';
  END IF;
  IF NOT (SELECT has_received_purchase FROM public.ingredients
          WHERE id = '50000000-0000-0000-0000-000000000003') THEN
    RAISE EXCEPTION 'Ingredient was not marked as having an actual purchase';
  END IF;
END
$weighted_first$;

INSERT INTO public.purchases (
  id, tenant_id, branch_id, supplier_id, reference_number, status
)
VALUES (
  '70000000-0000-0000-0000-000000000004',
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  'WEIGHTED-002',
  'draft'
);

INSERT INTO public.purchase_items (
  tenant_id, purchase_id, ingredient_id, quantity, unit_cost
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000004',
  '50000000-0000-0000-0000-000000000003',
  1000,
  0.80
);

UPDATE public.purchases
SET status = 'received'
WHERE id = '70000000-0000-0000-0000-000000000004';

DO $weighted_average$
BEGIN
  IF abs((SELECT cost_per_base_unit FROM public.ingredients
          WHERE id = '50000000-0000-0000-0000-000000000003') - 0.75) > 0.000001 THEN
    RAISE EXCEPTION 'Weighted average was not calculated as (1000*0.70 + 1000*0.80)/2000';
  END IF;
  IF (SELECT count(*) FROM public.ingredient_cost_history
      WHERE ingredient_id = '50000000-0000-0000-0000-000000000003'
        AND source_type = 'purchase_invoice'
        AND supplier_id = '30000000-0000-0000-0000-000000000001') <> 2 THEN
    RAISE EXCEPTION 'Supplier and invoice cost history was not recorded for both receipts';
  END IF;
  IF (SELECT old_cost_per_base_unit FROM public.ingredient_cost_history
      WHERE source_purchase_id = '70000000-0000-0000-0000-000000000004') <> 0.70
     OR
     (SELECT new_cost_per_base_unit FROM public.ingredient_cost_history
      WHERE source_purchase_id = '70000000-0000-0000-0000-000000000004') <> 0.75 THEN
    RAISE EXCEPTION 'Cost history did not preserve the before/after weighted average';
  END IF;
END
$weighted_average$;

-- Changing the reference estimate after the first invoice must not reset
-- the actual moving-average cost used by recipes.
UPDATE public.ingredients
SET purchase_quantity = 2,
    purchase_price = 900
WHERE id = '50000000-0000-0000-0000-000000000003';

DO $reference_priority$
BEGIN
  IF abs((SELECT cost_per_base_unit FROM public.ingredients
          WHERE id = '50000000-0000-0000-0000-000000000003') - 0.75) > 0.000001 THEN
    RAISE EXCEPTION 'Reference field edits overwrote the invoice-derived weighted average';
  END IF;
END
$reference_priority$;

-- Litres must normalize to millilitres before the reference unit cost is derived.
INSERT INTO public.ingredients (
  id, tenant_id, name, cost_per_base_unit,
  purchase_unit, purchase_quantity, purchase_price, base_unit
)
VALUES (
  '50000000-0000-0000-0000-000000000006',
  '10000000-0000-0000-0000-000000000001',
  'Milk Volume Conversion Regression',
  0, 'l', 1, 100, 'ml'
);

DO $volume_conversion$
BEGIN
  IF (SELECT base_unit FROM public.ingredients
      WHERE id = '50000000-0000-0000-0000-000000000006') <> 'ml'
     OR
     abs((SELECT cost_per_base_unit FROM public.ingredients
          WHERE id = '50000000-0000-0000-0000-000000000006') - 0.10) > 0.000001 THEN
    RAISE EXCEPTION 'Litre to millilitre reference conversion failed';
  END IF;
END
$volume_conversion$;

-- Invoice reconciliation: a 62 EGP line and a 60 EGP invoice total are valid
-- only when a 2 EGP invoice-level discount is explicitly recorded.
INSERT INTO public.ingredients (
  id, tenant_id, name, cost_per_base_unit,
  purchase_unit, purchase_quantity, purchase_price, base_unit
)
VALUES (
  '50000000-0000-0000-0000-000000000004',
  '10000000-0000-0000-0000-000000000001',
  'Invoice Reconciliation Regression',
  0, 'kg', 100, 62, 'g'
);

INSERT INTO public.purchases (
  id, tenant_id, branch_id, supplier_id, reference_number, status
)
VALUES (
  '70000000-0000-0000-0000-000000000005',
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  'TEST-ACPT-001',
  'draft'
);

INSERT INTO public.purchase_items (
  tenant_id, purchase_id, ingredient_id, quantity, unit_cost, purchase_total
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000005',
  '50000000-0000-0000-0000-000000000004',
  100000,
  0.00062,
  62
);

UPDATE public.purchases
SET discount_amount = 2
WHERE id = '70000000-0000-0000-0000-000000000005';

DO $invoice_reconciliation$
BEGIN
  IF (SELECT line_total FROM public.purchase_items
      WHERE purchase_id = '70000000-0000-0000-0000-000000000005') <> 62
     OR
     (SELECT unit_cost FROM public.purchase_items
      WHERE purchase_id = '70000000-0000-0000-0000-000000000005') <> 0.00062
     OR
     (SELECT subtotal_amount FROM public.purchases
      WHERE id = '70000000-0000-0000-0000-000000000005') <> 62
     OR
     (SELECT total_amount FROM public.purchases
      WHERE id = '70000000-0000-0000-0000-000000000005') <> 60 THEN
    RAISE EXCEPTION 'Invoice totals do not reconcile to 62 - 2 + 0 = 60';
  END IF;
END
$invoice_reconciliation$;



-- Cancelling an older, untouched receipt after a later receipt must remove
-- only the cancelled layer and recompute the current cost from remaining stock.
UPDATE public.purchases
SET status = 'cancelled',
    cancellation_reason = 'Cancel earlier receipt after later receipt'
WHERE id = '70000000-0000-0000-0000-000000000003';

DO $later_invoice_cancellation$
BEGIN
  IF abs((SELECT cost_per_base_unit FROM public.ingredients
          WHERE id = '50000000-0000-0000-0000-000000000003') - 0.80) > 0.000001 THEN
    RAISE EXCEPTION 'Cancelling the older invoice did not recompute cost from the remaining later receipt';
  END IF;
  IF (SELECT COALESCE(MAX(quantity), 0) FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND ingredient_id = '50000000-0000-0000-0000-000000000003') <> 1000 THEN
    RAISE EXCEPTION 'Cancelling the older invoice did not reverse only its own stock quantity';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ingredient_cost_history
    WHERE ingredient_id = '50000000-0000-0000-0000-000000000003'
      AND source_type = 'purchase_cancellation'
      AND source_purchase_id = '70000000-0000-0000-0000-000000000003'
      AND new_cost_per_base_unit = 0.80
  ) THEN
    RAISE EXCEPTION 'Older invoice cancellation cost history is missing or incorrect';
  END IF;
END
$later_invoice_cancellation$;

SELECT 'baseline inventory purchasing assertions passed' AS result;


-- Invoice-level discount must flow into movement cost, weighted average and recipes.
INSERT INTO public.ingredients (
  id, tenant_id, name, cost_per_base_unit,
  purchase_unit, purchase_quantity, purchase_price, base_unit
)
VALUES (
  '50000000-0000-0000-0000-000000000007',
  '10000000-0000-0000-0000-000000000001',
  'Discounted Purchase Cost Regression',
  0.12, 'kg', 1, 120, 'g'
);

INSERT INTO public.purchases (
  id, tenant_id, branch_id, supplier_id, reference_number, status
)
VALUES (
  '70000000-0000-0000-0000-000000000006',
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  'DISCOUNT-CANCEL-001',
  'draft'
);

INSERT INTO public.purchase_items (
  tenant_id, purchase_id, ingredient_id, quantity, unit_cost, purchase_total
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000006',
  '50000000-0000-0000-0000-000000000007',
  1000,
  0.60,
  600
);

UPDATE public.purchases
SET discount_amount = 50
WHERE id = '70000000-0000-0000-0000-000000000006';

UPDATE public.purchases
SET status = 'received'
WHERE id = '70000000-0000-0000-0000-000000000006';

DO $discounted_purchase_cost$
BEGIN
  IF (SELECT unit_cost FROM public.inventory_movements
      WHERE reference_id = '70000000-0000-0000-0000-000000000006'
        AND movement_type = 'purchase') <> 0.55 THEN
    RAISE EXCEPTION 'Inventory movement unit cost did not include the invoice discount';
  END IF;
  IF (SELECT cost_per_base_unit FROM public.ingredients
      WHERE id = '50000000-0000-0000-0000-000000000007') <> 0.55 THEN
    RAISE EXCEPTION 'Weighted average did not use the net discounted purchase cost';
  END IF;
  IF (SELECT amount FROM public.expenses
      WHERE purchase_id = '70000000-0000-0000-0000-000000000006') <> 550 THEN
    RAISE EXCEPTION 'Purchase expense did not equal the invoice net total';
  END IF;
END
$discounted_purchase_cost$;

UPDATE public.purchases
SET status = 'cancelled',
    cancellation_reason = 'Discounted invoice cancellation regression'
WHERE id = '70000000-0000-0000-0000-000000000006';

DO $discounted_purchase_cancellation$
BEGIN
  IF (SELECT status FROM public.purchases
      WHERE id = '70000000-0000-0000-0000-000000000006') <> 'cancelled' THEN
    RAISE EXCEPTION 'Received invoice did not transition to cancelled';
  END IF;
  IF (SELECT COALESCE(SUM(quantity), 0) FROM public.v_ingredient_stock
      WHERE tenant_id = '10000000-0000-0000-0000-000000000001'
        AND ingredient_id = '50000000-0000-0000-0000-000000000007') <> 0 THEN
    RAISE EXCEPTION 'Cancellation did not reverse the complete received quantity';
  END IF;
  IF (SELECT cost_per_base_unit FROM public.ingredients
      WHERE id = '50000000-0000-0000-0000-000000000007') <> 0.12 THEN
    RAISE EXCEPTION 'Cancellation did not restore the pre-invoice weighted cost';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.expenses reversal
    JOIN public.expenses original ON original.id = reversal.reversal_of
    WHERE original.purchase_id = '70000000-0000-0000-0000-000000000006'
      AND reversal.amount = -original.amount
      AND reversal.amount < 0
  ) THEN
    RAISE EXCEPTION 'Cancellation did not create a linked negative expense reversal';
  END IF;
  IF (SELECT SUM(amount) FROM public.expenses
      WHERE purchase_id = '70000000-0000-0000-0000-000000000006'
         OR reversal_of IN (SELECT id FROM public.expenses WHERE purchase_id = '70000000-0000-0000-0000-000000000006')) <> 0 THEN
    RAISE EXCEPTION 'Cancellation expense reversal did not offset the net invoice expense';
  END IF;
END
$discounted_purchase_cancellation$;


DO $historical_discount_backfill$
BEGIN
  IF (SELECT unit_cost FROM public.inventory_movements
      WHERE reference_id = '70000000-0000-0000-0000-000000000007'
        AND movement_type = 'purchase') <> 0.55 THEN
    RAISE EXCEPTION 'Backfill did not correct the historical purchase movement to net unit cost';
  END IF;
  IF (SELECT l.unit_cost
      FROM public.inventory_cost_layers l
      JOIN public.inventory_movements m ON m.id = l.source_movement_id
      WHERE m.reference_id = '70000000-0000-0000-0000-000000000007') <> 0.55 THEN
    RAISE EXCEPTION 'Backfill did not correct the historical FIFO layer unit cost';
  END IF;
  IF (SELECT a.unit_cost
      FROM public.inventory_cost_allocations a
      JOIN public.inventory_movements m ON m.id = a.movement_id
      WHERE m.notes = 'Backfill regression sale') <> 0.55 THEN
    RAISE EXCEPTION 'Backfill did not correct historical FIFO allocation cost';
  END IF;
  IF (SELECT cost_per_base_unit FROM public.ingredients
      WHERE id = '50000000-0000-0000-0000-000000000008') <> 0.55 THEN
    RAISE EXCEPTION 'Backfill did not reconcile the current moving-average cost';
  END IF;
  IF (SELECT SUM(remaining_quantity) FROM public.inventory_cost_layers
      WHERE ingredient_id = '50000000-0000-0000-0000-000000000008') <> 900 THEN
    RAISE EXCEPTION 'Backfill changed the historical remaining stock quantity';
  END IF;
END
$historical_discount_backfill$;

SELECT 'inventory purchasing and discount cancellation assertions passed' AS result;
