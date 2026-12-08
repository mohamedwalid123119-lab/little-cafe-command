-- Delivery details on the order.
--
-- Kept in their own table rather than new columns written by create_draft_order and
-- update_draft_order: those two functions carry the whole order-creation path and are
-- not covered by the local test fixture, so changing their bodies here would be
-- unverified surgery. A delivery order writes this row right after the order is
-- created, and the order detail reads it back.

begin;

create table if not exists public.order_delivery_details (
  order_id uuid primary key references public.orders(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  customer_name text not null,
  phone text not null,
  address text not null,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_order_delivery_details_tenant
  on public.order_delivery_details(tenant_id, created_at desc);

alter table public.order_delivery_details enable row level security;

drop policy if exists order_delivery_details_read on public.order_delivery_details;
create policy order_delivery_details_read on public.order_delivery_details
  for select to authenticated
  using (public.has_module(tenant_id, 'pos') or public.has_module(tenant_id, 'reports'));

drop policy if exists order_delivery_details_write on public.order_delivery_details;
create policy order_delivery_details_write on public.order_delivery_details
  for insert to authenticated
  with check (public.has_module(tenant_id, 'pos'));

drop policy if exists order_delivery_details_update on public.order_delivery_details;
create policy order_delivery_details_update on public.order_delivery_details
  for update to authenticated
  using (public.has_module(tenant_id, 'pos'))
  with check (public.has_module(tenant_id, 'pos'));

commit;
