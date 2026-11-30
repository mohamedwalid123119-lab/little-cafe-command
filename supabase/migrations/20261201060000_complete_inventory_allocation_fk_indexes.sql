-- Complete the two allocation-table FK indexes whose generated names collided
-- with the 60-character identifier limit in the prior generic migration.
CREATE INDEX IF NOT EXISTS idx_ica_ingredient_tenant
  ON public.inventory_cost_allocations (ingredient_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_ica_tenant
  ON public.inventory_cost_allocations (tenant_id);
