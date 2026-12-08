-- Targeted schema for the FIFO costing validation.
--
-- It carries only what the money path touches: the catalog, the inventory
-- ledger, the FIFO layers, the order and payment tables, and the permission
-- helpers those functions call. The real function bodies are appended by
-- supabase/tests/fixtures/build_fifo_fixture.py so nothing here can drift from
-- the migrations that own them.

create extension if not exists pgcrypto;

do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end
$roles$;

create schema if not exists auth;

create or replace function auth.uid()
returns uuid
language sql
stable
as $function$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$function$;

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vat_percent numeric(5,2) not null default 14,
  prices_include_vat boolean not null default true,
  target_food_cost_percent numeric(5,2) not null default 30,
  is_archived boolean not null default false
);

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  is_main boolean not null default false,
  is_active boolean not null default true,
  unique (id, tenant_id)
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null,
  branch_id uuid,
  role text not null default 'owner',
  is_active boolean not null default true
);

create table public.cash_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  status text not null default 'open',
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);

create table public.units (
  code text primary key,
  name_ar text,
  dimension text not null,
  factor_to_base numeric not null,
  sort_order integer
);

insert into public.units (code, name_ar, dimension, factor_to_base, sort_order) values
  ('g','جرام','mass',1,1),
  ('kg','كيلو','mass',1000,2),
  ('ml','مللي','volume',1,3),
  ('l','لتر','volume',1000,4),
  ('pcs','قطعة','count',1,5)
on conflict (code) do nothing;

create table public.ingredients (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  kind text not null default 'raw',
  base_unit text not null default 'g',
  purchase_unit text not null default 'g',
  purchase_quantity numeric(14,4) not null default 1,
  purchase_price numeric(14,4) not null default 0,
  cost_per_base_unit numeric(20,8) not null default 0,
  has_received_purchase boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (id, tenant_id)
);

create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  kind text not null default 'menu_item',
  yield_quantity numeric(14,4) not null default 1,
  yield_unit text not null default 'pcs',
  waste_percent numeric(5,2) not null default 0,
  ingredient_cost numeric(16,4) not null default 0,
  packaging_cost numeric(16,4) not null default 0,
  optional_cost numeric(16,4) not null default 0,
  waste_cost numeric(16,4) not null default 0,
  total_cost numeric(16,4) not null default 0,
  cost_per_unit numeric(20,8) not null default 0,
  cost_per_portion numeric(16,4) not null default 0,
  cost_updated_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);

create table public.recipe_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  recipe_id uuid not null,
  ingredient_id uuid,
  sub_recipe_id uuid,
  quantity numeric(14,4) not null,
  unit text not null references public.units(code),
  is_optional boolean not null default false,
  sort_order integer not null default 0,
  line_cost numeric(16,4) not null default 0,
  created_at timestamptz not null default now(),
  check ((ingredient_id is null) <> (sub_recipe_id is null)),
  foreign key (recipe_id, tenant_id) references public.recipes(id, tenant_id) on delete cascade,
  foreign key (ingredient_id, tenant_id) references public.ingredients(id, tenant_id) on delete restrict
);

create table public.recipe_cost_snapshots (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  ingredient_cost numeric(16,4) not null,
  packaging_cost numeric(16,4) not null,
  waste_cost numeric(16,4) not null,
  total_cost numeric(16,4) not null,
  cost_per_portion numeric(16,4) not null,
  reason text,
  created_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  image_path text,
  is_active boolean not null default true,
  category_id uuid
);

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  name text,
  temperature text,
  is_active boolean not null default true,
  selling_price numeric(14,2) not null default 0,
  recipe_id uuid
);

create table public.modifiers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  price_delta numeric(14,2) not null default 0,
  ingredient_id uuid,
  quantity numeric(14,4) not null default 0,
  unit text not null default 'g',
  is_active boolean not null default true
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  cash_session_id uuid,
  order_type text not null default 'dine_in',
  order_source text not null default 'pos',
  online_order_status text,
  status text not null default 'pending',
  payment_status text not null default 'unpaid',
  payment_method text,
  paid_at timestamptz,
  table_label text,
  order_number bigint not null,
  total numeric(14,2) not null default 0,
  tax numeric(14,2) not null default 0,
  barista_status text not null default 'not_sent',
  barista_preparation_status text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid,
  variant_id uuid,
  product_name text,
  quantity numeric(14,3) not null default 1,
  unit_price numeric(14,2) not null default 0,
  unit_cost numeric(20,8),
  notes text
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  ingredient_id uuid not null,
  movement_type text not null,
  quantity numeric(14,3) not null,
  unit_cost numeric(20,8) not null default 0,
  reference_id uuid,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table public.inventory_cost_layers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  ingredient_id uuid not null,
  source_movement_id uuid not null unique,
  received_at timestamptz not null,
  original_quantity numeric(14,3) not null,
  remaining_quantity numeric(14,3) not null,
  unit_cost numeric(14,4) not null,
  created_at timestamptz not null default now()
);

create table public.inventory_cost_allocations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  ingredient_id uuid not null,
  movement_id uuid not null references public.inventory_movements(id) on delete cascade,
  cost_layer_id uuid not null references public.inventory_cost_layers(id),
  quantity numeric(14,3) not null,
  unit_cost numeric(14,4) not null,
  created_at timestamptz not null default now()
);

-- Permission helpers the real RPCs call. The fixture grants everything and
-- asserts the money behaviour; role rules are validated separately.
create or replace function public.can_write(_tenant uuid, _module text)
returns boolean language sql stable as $function$ select true $function$;

create or replace function public.has_module(_tenant uuid, _module text)
returns boolean language sql stable as $function$ select true $function$;

create or replace function public.platform_admin_has_operational_support_session(_tenant uuid)
returns boolean language sql stable as $function$ select false $function$;

create or replace function public.tenant_is_writable(_tenant uuid)
returns boolean language sql stable as $function$ select true $function$;

-- Purchase invoices: the source of a cost layer.
create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  unique (id, tenant_id)
);

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  supplier_id uuid,
  reference_number text,
  status text not null default 'draft',
  total_amount numeric(14,2) not null default 0,
  notes text,
  received_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, tenant_id)
);

create table public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  purchase_id uuid not null,
  ingredient_id uuid not null,
  quantity numeric(14,3) not null,
  unit_cost numeric(12,4) not null,
  line_total numeric(14,2) generated always as (round(quantity * unit_cost, 2)) stored,
  created_at timestamptz not null default now(),
  foreign key (purchase_id, tenant_id) references public.purchases(id, tenant_id) on delete cascade,
  foreign key (ingredient_id, tenant_id) references public.ingredients(id, tenant_id)
);

create table public.ingredient_cost_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  ingredient_id uuid not null,
  old_purchase_price numeric(14,4),
  new_purchase_price numeric(14,4) not null,
  old_purchase_quantity numeric(14,4),
  new_purchase_quantity numeric(14,4) not null,
  old_purchase_unit text,
  new_purchase_unit text not null,
  old_cost_per_base_unit numeric(20,8),
  new_cost_per_base_unit numeric(20,8) not null,
  changed_by uuid,
  source_type text,
  source_purchase_id uuid,
  created_at timestamptz not null default now()
);
