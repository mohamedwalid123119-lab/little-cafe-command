-- Seed a separate tenant so this fixture can run before the main lifecycle assertions.
INSERT INTO public.tenants (id, status)
VALUES ('11000000-0000-0000-0000-000000000008', 'active');
INSERT INTO public.branches (id, tenant_id)
VALUES ('21000000-0000-0000-0000-000000000008', '11000000-0000-0000-0000-000000000008');
INSERT INTO public.suppliers (id, tenant_id, name)
VALUES ('31000000-0000-0000-0000-000000000008', '11000000-0000-0000-0000-000000000008', 'Backfill Test Supplier');
INSERT INTO public.memberships (tenant_id, user_id, role, is_active)
VALUES (
  '11000000-0000-0000-0000-000000000008',
  '41000000-0000-0000-0000-000000000008',
  'owner',
  true
);
SELECT set_config('request.jwt.claim.sub', '41000000-0000-0000-0000-000000000008', false);

-- Seed a legacy received invoice with an invoice-level discount before the repair migration.
INSERT INTO public.ingredients (
  id, tenant_id, name, cost_per_base_unit,
  purchase_unit, purchase_quantity, purchase_price, base_unit
)
VALUES (
  '50000000-0000-0000-0000-000000000008',
  '11000000-0000-0000-0000-000000000008',
  'Historical Discount Backfill Regression',
  0.12, 'kg', 1, 120, 'g'
);

INSERT INTO public.purchases (
  id, tenant_id, branch_id, supplier_id, reference_number, status
)
VALUES (
  '70000000-0000-0000-0000-000000000007',
  '11000000-0000-0000-0000-000000000008',
  '21000000-0000-0000-0000-000000000008',
  '31000000-0000-0000-0000-000000000008',
  'DISCOUNT-BACKFILL-001',
  'draft'
);

INSERT INTO public.purchase_items (
  tenant_id, purchase_id, ingredient_id, quantity, unit_cost, purchase_total
)
VALUES (
  '11000000-0000-0000-0000-000000000008',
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
  '11000000-0000-0000-0000-000000000008',
  '21000000-0000-0000-0000-000000000008',
  '50000000-0000-0000-0000-000000000008',
  'sale',
  -100,
  0.60,
  'Backfill regression sale',
  auth.uid()
);
