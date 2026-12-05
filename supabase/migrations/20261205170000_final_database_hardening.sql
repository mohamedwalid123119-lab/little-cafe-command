-- Final production database hardening after inventory purchasing and online-order migrations.
-- Preserve existing tenant access semantics while consolidating permissive RLS policies.
-- Add indexes for uncovered public-schema foreign keys and remove one redundant index.

begin;

-- Purchase policies were added after the earlier global RLS consolidation.
-- Keep both the legacy inventory entitlement and the newer purchasing entitlement.
drop policy if exists purchases_read_inventory on public.purchases;
drop policy if exists purchases_insert_inventory on public.purchases;
drop policy if exists purchases_update_inventory on public.purchases;

drop policy if exists rls_merged_purchases_select on public.purchases;
create policy rls_merged_purchases_select on public.purchases
for select to authenticated
using (
  platform_admin_has_operational_support_session(tenant_id)
  or platform_admin_has_support_session(tenant_id)
  or has_module(tenant_id, 'purchasing')
  or has_module(tenant_id, 'inventory')
);

drop policy if exists rls_merged_purchases_insert on public.purchases;
create policy rls_merged_purchases_insert on public.purchases
for insert to authenticated
with check (
  platform_admin_has_operational_support_session(tenant_id)
  or can_write(tenant_id, 'purchasing')
  or can_write(tenant_id, 'inventory')
);

drop policy if exists rls_merged_purchases_update on public.purchases;
create policy rls_merged_purchases_update on public.purchases
for update to authenticated
using (
  platform_admin_has_operational_support_session(tenant_id)
  or can_write(tenant_id, 'purchasing')
  or can_write(tenant_id, 'inventory')
)
with check (
  platform_admin_has_operational_support_session(tenant_id)
  or can_write(tenant_id, 'purchasing')
  or can_write(tenant_id, 'inventory')
);

-- Purchase items: retain inventory and purchasing access. Deletion remains
-- restricted to draft invoices; support mode retains its explicit override.
drop policy if exists purchase_items_read_inventory on public.purchase_items;
drop policy if exists purchase_items_insert_inventory on public.purchase_items;
drop policy if exists purchase_items_update_inventory on public.purchase_items;
drop policy if exists purchase_items_delete_drafts_inventory on public.purchase_items;

drop policy if exists rls_merged_purchase_items_select on public.purchase_items;
create policy rls_merged_purchase_items_select on public.purchase_items
for select to authenticated
using (
  platform_admin_has_operational_support_session(tenant_id)
  or platform_admin_has_support_session(tenant_id)
  or has_module(tenant_id, 'purchasing')
  or has_module(tenant_id, 'inventory')
);

drop policy if exists rls_merged_purchase_items_insert on public.purchase_items;
create policy rls_merged_purchase_items_insert on public.purchase_items
for insert to authenticated
with check (
  platform_admin_has_operational_support_session(tenant_id)
  or can_write(tenant_id, 'purchasing')
  or can_write(tenant_id, 'inventory')
);

drop policy if exists rls_merged_purchase_items_update on public.purchase_items;
create policy rls_merged_purchase_items_update on public.purchase_items
for update to authenticated
using (
  platform_admin_has_operational_support_session(tenant_id)
  or can_write(tenant_id, 'purchasing')
  or can_write(tenant_id, 'inventory')
)
with check (
  platform_admin_has_operational_support_session(tenant_id)
  or can_write(tenant_id, 'purchasing')
  or can_write(tenant_id, 'inventory')
);

drop policy if exists rls_merged_purchase_items_delete on public.purchase_items;
create policy rls_merged_purchase_items_delete on public.purchase_items
for delete to authenticated
using (
  platform_admin_has_operational_support_session(tenant_id)
  or (
    (can_write(tenant_id, 'purchasing') or can_write(tenant_id, 'inventory'))
    and exists (
      select 1
      from public.purchases p
      where p.id = purchase_items.purchase_id
        and p.tenant_id = purchase_items.tenant_id
        and p.status = 'draft'
    )
  )
);

-- Expense read access from the inventory-linked purchase-invoice flow is
-- retained alongside expense/report/support access.
drop policy if exists expenses_read_purchase_invoices on public.expenses;
drop policy if exists rls_merged_expenses_select on public.expenses;
create policy rls_merged_expenses_select on public.expenses
for select to authenticated
using (
  has_module(tenant_id, 'expenses')
  or has_module(tenant_id, 'reports')
  or platform_admin_has_operational_support_session(tenant_id)
  or platform_admin_has_support_session(tenant_id)
  or (purchase_id is not null and has_module(tenant_id, 'inventory'))
);

-- These earlier SELECT policies are subsets of the consolidated policies.
drop policy if exists members_read_inventory_cost_allocations on public.inventory_cost_allocations;
drop policy if exists members_read_inventory_cost_layers on public.inventory_cost_layers;
drop policy if exists movements_read_inventory on public.inventory_movements;

-- Add indexes for uncovered public-schema foreign keys.
create index if not exists expenses_purchase_tenant_idx
  on public.expenses (purchase_id, tenant_id);
create index if not exists expenses_reversal_tenant_idx
  on public.expenses (reversal_of, tenant_id);

create index if not exists inventory_adjustment_requests_branch_tenant_idx
  on public.inventory_adjustment_requests (branch_id, tenant_id);
create index if not exists inventory_adjustment_requests_ingredient_tenant_idx
  on public.inventory_adjustment_requests (ingredient_id, tenant_id);

create index if not exists inventory_stocktake_items_branch_tenant_idx
  on public.inventory_stocktake_items (branch_id, tenant_id);
create index if not exists inventory_stocktake_items_ingredient_tenant_idx
  on public.inventory_stocktake_items (ingredient_id, tenant_id);
create index if not exists inventory_stocktake_items_tenant_idx
  on public.inventory_stocktake_items (tenant_id);

create index if not exists inventory_stocktakes_branch_tenant_idx
  on public.inventory_stocktakes (branch_id, tenant_id);

create index if not exists orders_online_order_cancelled_by_idx
  on public.orders (online_order_cancelled_by);
create index if not exists orders_online_order_reviewed_by_idx
  on public.orders (online_order_reviewed_by);

create index if not exists purchase_attachments_purchase_tenant_idx
  on public.purchase_attachments (purchase_id, tenant_id);
create index if not exists purchase_attachments_tenant_idx
  on public.purchase_attachments (tenant_id);

create index if not exists purchase_payments_branch_tenant_idx
  on public.purchase_payments (branch_id, tenant_id);
create index if not exists purchase_payments_cash_session_branch_tenant_idx
  on public.purchase_payments (cash_session_id, branch_id, tenant_id);
create index if not exists purchase_payments_purchase_tenant_idx
  on public.purchase_payments (purchase_id, tenant_id);
create index if not exists purchase_payments_tenant_idx
  on public.purchase_payments (tenant_id);

create index if not exists supplier_return_items_ingredient_tenant_idx
  on public.supplier_return_items (ingredient_id, tenant_id);
create index if not exists supplier_return_items_return_tenant_idx
  on public.supplier_return_items (return_id, tenant_id);
create index if not exists supplier_return_items_tenant_idx
  on public.supplier_return_items (tenant_id);

create index if not exists supplier_returns_branch_tenant_idx
  on public.supplier_returns (branch_id, tenant_id);
create index if not exists supplier_returns_purchase_tenant_idx
  on public.supplier_returns (purchase_id, tenant_id);
create index if not exists supplier_returns_supplier_tenant_idx
  on public.supplier_returns (supplier_id, tenant_id);

create index if not exists tenant_menu_settings_updated_by_idx
  on public.tenant_menu_settings (updated_by);
create index if not exists tenants_archived_by_idx
  on public.tenants (archived_by);

-- This non-unique index exactly duplicates the unique index on the same key.
drop index if exists public.inventory_stocktake_items_parent_idx;

commit;
