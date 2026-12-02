-- Minimal isolated PostgreSQL schema for exercising the multi-ticket migration.
-- This fixture is used only by GitHub Actions; it never connects to production.

do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end
$roles$;

create schema auth;

create function auth.uid()
returns uuid
language sql
stable
as $$
  select '00000000-0000-0000-0000-000000000001'::uuid
$$;

create table public.tenants (
  id uuid primary key,
  prices_include_vat boolean not null default false,
  vat_percent numeric(5,2) not null default 0
);

create table public.branches (
  id uuid primary key,
  tenant_id uuid not null,
  is_active boolean not null default true
);

create table public.cash_sessions (
  id uuid primary key,
  tenant_id uuid not null,
  branch_id uuid not null,
  status text not null,
  opened_at timestamptz not null default now()
);

create table public.memberships (
  tenant_id uuid not null,
  user_id uuid not null,
  is_active boolean not null default true,
  role text not null,
  branch_id uuid
);

create table public.products (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  is_active boolean not null default true
);

create table public.recipes (
  id uuid primary key,
  tenant_id uuid not null,
  cost_per_portion numeric
);

create table public.product_variants (
  id uuid primary key,
  tenant_id uuid not null,
  product_id uuid not null,
  name text,
  is_active boolean not null default true,
  selling_price numeric not null,
  recipe_id uuid
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  cash_session_id uuid,
  order_type text not null,
  status text not null,
  subtotal numeric not null default 0,
  discount numeric not null default 0,
  tax numeric not null default 0,
  total numeric not null default 0,
  payment_method text,
  notes text,
  created_by uuid,
  payment_status text not null,
  paid_at timestamptz,
  table_label text,
  barista_status text,
  barista_rejection_reason text,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_number bigint
);

-- Simulate the production constraint that the migration must replace.
create unique index uq_orders_one_unpaid_order_per_table
  on public.orders (tenant_id, branch_id, lower(btrim(table_label)))
  where order_type = 'dine_in'
    and table_label is not null
    and status in ('draft', 'pending')
    and payment_status = 'unpaid'
    and deleted_at is null;

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  order_id uuid not null,
  product_id uuid not null,
  variant_id uuid not null,
  product_name text not null,
  quantity numeric not null,
  unit_price numeric not null,
  unit_cost numeric,
  notes text
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  ingredient_id uuid,
  movement_type text not null,
  quantity numeric not null,
  unit_cost numeric,
  reference_id uuid,
  notes text,
  created_by uuid
);

create function public.can_write(_tenant uuid, _module text)
returns boolean
language sql
stable
as $$ select true $$;

create function public.platform_admin_has_operational_support_session(_tenant uuid)
returns boolean
language sql
stable
as $$ select true $$;

create function public.recipe_consumption(_recipe uuid, _quantity numeric)
returns table (ingredient_id uuid, quantity numeric)
language sql
immutable
as $$ select null::uuid, 0::numeric where false $$;

create function public.pay_order(_order uuid, _payment_method text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.orders
  set status = 'completed',
      payment_status = 'paid',
      payment_method = _payment_method,
      paid_at = now(),
      updated_at = now()
  where id = _order
    and status = 'pending'
    and payment_status = 'unpaid';

  if not found then
    raise exception 'stub pay_order could not settle ticket';
  end if;

  return _order;
end
$$;

-- Match the existing production RPC ACL so CREATE OR REPLACE can be
-- verified to preserve its authenticated-only execute permission.
create function public.create_draft_order(
  _tenant uuid, _branch uuid, _items jsonb, _order_type text,
  _table_label text, _discount numeric, _notes text
)
returns uuid
language sql
as $stub$ select null::uuid $stub$;

revoke all on function public.create_draft_order(uuid,uuid,jsonb,text,text,numeric,text)
  from public, anon;
grant execute on function public.create_draft_order(uuid,uuid,jsonb,text,text,numeric,text)
  to authenticated;

create function public.seed_catalog_after_tenant_insert()
returns trigger
language plpgsql
as $trigger$
begin
  return new;
end
$trigger$;
