-- Seed a legacy received invoice with an invoice-level discount before the repair migration.
INSERT INTO public.ingredients (
  id, tenant_id, name, cost_per_base_unit,
  purchase_unit, purchase_quantity, purchase_price, base_unit
)
VALUES (
  '50000000-0000-0000-0000-000000000008',
  '10000000-0000-0000-0000-000000000001',
  'Historical Discount Backfill Regression',
  0.12, 'kg', 1, 120, 'g'
);

INSERT INTO public.purchases (
  id, tenant_id, branch_id, supplier_id, reference_number, status
)
VALUES (
  '70000000-0000-0000-0000-000000000007',
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  'DISCOUNT-BACKFILL-001',
  'draft'
);

INSERT INTO public.purchase_items (
  tenant_id, purchase_id, ingredient_id, quantity, unit_cost, purchase_total
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000007',
  '50000000-0000-0000-0000-000000000008',
  1000,
  0.60,
  600
);

UPDATE public.purchases
SET discount_amount = 50
WHERE id = '70000000-0000-0000-0000-000000000007';

UPDATE public.purchases
SET status = 'received'
WHERE id = '70000000-0000-0000-0000-000000000007';

-- Consume part of the batch so the backfill must also repair an existing allocation.
INSERT INTO public.inventory_movements (
  tenant_id, branch_id, ingredient_id, movement_type,
  quantity, unit_cost, notes, created_by
)
VALUES (
  '10000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000008',
  'sale',
  -100,
  0.60,
  'Backfill regression sale',
  auth.uid()
);
