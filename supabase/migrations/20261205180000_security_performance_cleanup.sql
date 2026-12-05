-- Final security and RLS performance cleanup.
begin;

-- Trigger functions are invoked by PostgreSQL triggers, not through the public RPC API.
revoke all on function public.prevent_active_membership_for_archived_tenant() from public, anon, authenticated;

-- Cache auth.uid() once per statement instead of evaluating it for every row.
drop policy if exists inventory_adjustment_requests_create on public.inventory_adjustment_requests;
create policy inventory_adjustment_requests_create on public.inventory_adjustment_requests
for insert to authenticated
with check (
  can_write(tenant_id, 'inventory')
  and created_by = (select auth.uid())
  and exists (
    select 1 from public.memberships m
    where m.tenant_id = inventory_adjustment_requests.tenant_id
      and m.user_id = (select auth.uid())
      and m.is_active
      and (
        m.role = 'owner'
        or m.branch_id is null
        or m.branch_id = inventory_adjustment_requests.branch_id
      )
  )
);

drop policy if exists purchase_attachments_insert_inventory on public.purchase_attachments;
create policy purchase_attachments_insert_inventory on public.purchase_attachments
for insert to authenticated
with check (
  can_write(tenant_id, 'inventory')
  and uploaded_by = (select auth.uid())
  and exists (
    select 1 from public.purchases p
    where p.id = purchase_attachments.purchase_id
      and p.tenant_id = purchase_attachments.tenant_id
      and p.status in ('draft', 'received')
  )
);

drop policy if exists purchase_payments_insert_owner_manager on public.purchase_payments;
create policy purchase_payments_insert_owner_manager on public.purchase_payments
for insert to authenticated
with check (
  can_write(tenant_id, 'inventory')
  and created_by = (select auth.uid())
  and exists (
    select 1 from public.memberships m
    where m.tenant_id = purchase_payments.tenant_id
      and m.user_id = (select auth.uid())
      and m.is_active
      and m.role in ('owner', 'manager')
      and (m.role = 'owner' or m.branch_id is null or m.branch_id = purchase_payments.branch_id)
  )
);

drop policy if exists supplier_return_items_delete_draft on public.supplier_return_items;
create policy supplier_return_items_delete_draft on public.supplier_return_items
for delete to authenticated
using (
  can_write(tenant_id, 'inventory')
  and exists (
    select 1 from public.supplier_returns r
    where r.id = supplier_return_items.return_id
      and r.tenant_id = supplier_return_items.tenant_id
      and r.status = 'draft'
      and r.created_by = (select auth.uid())
  )
);

drop policy if exists supplier_return_items_insert_draft on public.supplier_return_items;
create policy supplier_return_items_insert_draft on public.supplier_return_items
for insert to authenticated
with check (
  can_write(tenant_id, 'inventory')
  and exists (
    select 1 from public.supplier_returns r
    where r.id = supplier_return_items.return_id
      and r.tenant_id = supplier_return_items.tenant_id
      and r.status = 'draft'
      and r.created_by = (select auth.uid())
  )
);

drop policy if exists supplier_return_items_update_draft on public.supplier_return_items;
create policy supplier_return_items_update_draft on public.supplier_return_items
for update to authenticated
using (
  can_write(tenant_id, 'inventory')
  and exists (
    select 1 from public.supplier_returns r
    where r.id = supplier_return_items.return_id
      and r.tenant_id = supplier_return_items.tenant_id
      and r.status = 'draft'
      and r.created_by = (select auth.uid())
  )
)
with check (
  can_write(tenant_id, 'inventory')
  and exists (
    select 1 from public.supplier_returns r
    where r.id = supplier_return_items.return_id
      and r.tenant_id = supplier_return_items.tenant_id
      and r.status = 'draft'
      and r.created_by = (select auth.uid())
  )
);

drop policy if exists supplier_returns_insert_inventory on public.supplier_returns;
create policy supplier_returns_insert_inventory on public.supplier_returns
for insert to authenticated
with check (
  can_write(tenant_id, 'inventory')
  and created_by = (select auth.uid())
  and status = 'draft'
  and exists (
    select 1 from public.memberships m
    where m.tenant_id = supplier_returns.tenant_id
      and m.user_id = (select auth.uid())
      and m.is_active
      and m.role in ('owner', 'manager')
      and (m.role = 'owner' or m.branch_id is null or m.branch_id = supplier_returns.branch_id)
  )
);

drop policy if exists supplier_returns_read_inventory on public.supplier_returns;
create policy supplier_returns_read_inventory on public.supplier_returns
for select to authenticated
using (
  has_module(tenant_id, 'inventory')
  and exists (
    select 1 from public.memberships m
    where m.tenant_id = supplier_returns.tenant_id
      and m.user_id = (select auth.uid())
      and m.is_active
      and (m.role = 'owner' or m.branch_id is null or m.branch_id = supplier_returns.branch_id)
  )
);

drop policy if exists supplier_returns_update_draft on public.supplier_returns;
create policy supplier_returns_update_draft on public.supplier_returns
for update to authenticated
using (
  can_write(tenant_id, 'inventory')
  and status = 'draft'
  and created_by = (select auth.uid())
)
with check (
  can_write(tenant_id, 'inventory')
  and status = 'draft'
  and created_by = (select auth.uid())
);

commit;