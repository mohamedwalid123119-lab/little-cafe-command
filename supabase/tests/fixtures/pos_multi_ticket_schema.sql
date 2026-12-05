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
create schema private;

create type public.tenant_status as enum ('trial', 'active', 'suspended', 'cancelled');
create type public.subscription_status as enum ('trialing', 'active', 'past_due', 'suspended', 'cancelled', 'expired', 'paused');
create type public.app_role as enum ('platform_admin', 'platform_support');

-- Minimal helper signatures referenced by the API-defaults hardening migration.
create type public.unit_dimension as enum ('weight', 'volume', 'count', 'length');
create type public.tenant_role as enum ('owner', 'manager', 'cashier', 'barista', 'captain', 'inventory_manager');

create function public.base_unit_for(_dim public.unit_dimension)
returns text language sql immutable as $fixture$ select _dim::text $fixture$;

create function public.role_default_modules(_role public.tenant_role)
returns text[] language sql immutable as $fixture$ select array['pos']::text[] $fixture$;

create function public.unit_dim(_code text)
returns public.unit_dimension language sql stable as $fixture$
  select case when _code = 'kg' then 'weight'::public.unit_dimension else 'count'::public.unit_dimension end
$fixture$;

create function public.set_updated_at()
returns trigger language plpgsql as $fixture$
begin
  new.updated_at := now();
  return new;
end
$fixture$;

create table auth.users (id uuid primary key, email text);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000001', 'admin@example.test');

create function auth.uid()
returns uuid
language sql
stable
as $uid$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), '')::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid
  )
$uid$;

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);
insert into public.user_roles (user_id, role)
values ('00000000-0000-0000-0000-000000000001', 'platform_admin');

create function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select _user_id is not null
    and (_user_id = auth.uid() or auth.uid() is null)
    and exists (select 1 from public.user_roles ur where ur.user_id = _user_id and ur.role = _role);
$function$;

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  actor_id uuid,
  action text not null,
  entity_type text,
  entity_id uuid,
  summary text,
  details jsonb,
  created_at timestamptz not null default now()
);

create table public.platform_support_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  actor_id uuid not null,
  reason text not null,
  access_mode text not null default 'operational',
  expires_at timestamptz not null,
  ended_at timestamptz,
  ended_reason text,
  created_at timestamptz not null default now()
);

create table public.tenants (
  id uuid primary key,
  name text not null default 'Fixture Cafe',
  phone text,
  city text,
  created_at timestamptz not null default now(),
  currency text not null default 'EGP',
  status public.tenant_status not null default 'active',
  prices_include_vat boolean not null default false,
  vat_percent numeric(5,2) not null default 0
);

create table public.branches (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null default 'Main Branch',
  is_active boolean not null default true,
  unique (id, tenant_id)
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

create table public.categories (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  name_en text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  deleted_at timestamptz
);

create table public.ingredients (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null default 'Fixture ingredient',
  cost_per_base_unit numeric not null default 0
);

create table public.products (
  id uuid primary key,
  tenant_id uuid not null,
  category_id uuid,
  name text not null,
  name_en text,
  description text,
  description_en text,
  image_path text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  deleted_at timestamptz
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
  name_en text,
  temperature text not null default 'hot',
  is_active boolean not null default true,
  selling_price numeric not null,
  recipe_id uuid,
  sort_order integer not null default 0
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
  sent_to_barista_at timestamptz,
  barista_responded_at timestamptz,
  barista_rejection_reason text,
  deleted_at timestamptz,
  deleted_by uuid,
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
  line_total numeric generated always as (round(quantity * unit_price, 2)) stored,
  unit_cost numeric,
  notes text
);

create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  order_id uuid,
  actor_id uuid,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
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
  created_by uuid,
  created_at timestamptz not null default now()
);

create table public.inventory_cost_layers (
  id uuid primary key default gen_random_uuid(),
  remaining_quantity numeric not null default 0,
  original_quantity numeric not null default 0
);

create table public.inventory_cost_allocations (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid not null,
  cost_layer_id uuid not null,
  quantity numeric not null
);

create table public.subscription_plans (
  id uuid primary key,
  features jsonb not null default '{}'::jsonb
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  plan_id uuid not null,
  status public.subscription_status not null,
  current_period_end timestamptz,
  trial_ends_at timestamptz,
  grace_period_ends_at timestamptz,
  plan_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create function public.tenant_is_writable(_tenant uuid)
returns boolean
language sql
stable
as $fixture$ select true $fixture$;

create function public.has_module(_tenant uuid, _module text)
returns boolean
language sql
stable
as $fixture$ select true $fixture$;

create function public.can_write(_tenant uuid, _module text)
returns boolean
language sql
stable
as $$ select true $$;

-- Legacy instant-sale RPC present in production; the migration must disable it.
create function public.create_sale(
  _tenant uuid,
  _branch uuid,
  _items jsonb,
  _payment_method text,
  _order_type text,
  _discount numeric,
  _notes text
)
returns uuid
language sql
as $fixture$ select gen_random_uuid() $fixture$;
revoke execute on function public.create_sale(uuid, uuid, jsonb, text, text, numeric, text)
  from public, anon;
grant execute on function public.create_sale(uuid, uuid, jsonb, text, text, numeric, text)
  to authenticated;

create function private.platform_admin_has_operational_support_session(_tenant uuid)
returns boolean
language sql
stable
as $fixture$ select false $fixture$;

create function public.platform_admin_has_operational_support_session(_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fixture$ select true $fixture$;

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
as $pay_order_stub$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = _order for update;
  if not found then raise exception 'stub order not found'; end if;
  if v_order.status <> 'pending' or v_order.payment_status <> 'unpaid' then
    raise exception 'stub order is not payable';
  end if;
  update public.orders
  set status = 'completed',
      payment_status = 'paid',
      payment_method = _payment_method,
      paid_at = now(),
      updated_at = now()
  where id = _order;
  return _order;
end
$pay_order_stub$;

create function public.send_order_to_barista(_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $send_order_stub$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = _order for update;
  if not found then raise exception 'stub order not found'; end if;
  if v_order.status <> 'pending' then
    raise exception 'stub order is not pending';
  end if;
  update public.orders set barista_status = 'sent', sent_to_barista_at = now()
  where id = _order;
end
$send_order_stub$;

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


-- Fixtures for the final RLS/index performance cleanup migration.
alter table public.tenants add column admin_suspended_by uuid;
create index idx_fk_tenants_tenants_admin_suspended_by_fkey on public.tenants(admin_suspended_by);
create index tenants_admin_suspended_by_idx on public.tenants(admin_suspended_by);

create table public.cafes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null
);
alter table public.cafes enable row level security;
create policy "Authenticated users can create cafes"
on public.cafes for insert to authenticated
with check (owner_id = auth.uid());

-- Simulate the broad legacy API grants present on the hosted project.
grant all on all tables in schema public to anon;
create sequence public.fixture_sensitive_sequence;
grant all on sequence public.fixture_sensitive_sequence to anon;

-- Legacy endpoint present on production; the hardening migration must retire
-- its authenticated API grant without affecting the new draft/payment RPCs.
create or replace function public.create_sale(
  _tenant uuid, _branch uuid, _items jsonb,
  _payment_method text default 'cash',
  _order_type text default 'dine_in',
  _discount numeric default 0,
  _notes text default null
)
returns uuid
language sql
security definer
set search_path = ''
as $function$ select null::uuid $function$;
grant execute on function public.create_sale(uuid,uuid,jsonb,text,text,numeric,text)
  to authenticated;


-- Fixtures for semantics-preserving RLS policy consolidation.
alter table public.branches enable row level security;
create policy fixture_member_read_branches
  on public.branches for select to authenticated
  using (tenant_id = auth.uid());
create policy fixture_support_all_branches
  on public.branches for all to authenticated
  using (public.platform_admin_has_operational_support_session(tenant_id))
  with check (public.platform_admin_has_operational_support_session(tenant_id));
create policy fixture_member_insert_branches
  on public.branches for insert to authenticated
  with check (tenant_id = auth.uid());

create schema storage;
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null,
  name text not null
);
alter table storage.objects enable row level security;
create policy fixture_storage_read_a
  on storage.objects for select to authenticated
  using (bucket_id = 'product-images');
create policy fixture_storage_read_b
  on storage.objects for select to authenticated
  using (bucket_id = 'product-images');
create policy fixture_storage_delete_a
  on storage.objects for delete to authenticated
  using (bucket_id = 'product-images');
create policy fixture_storage_delete_b
  on storage.objects for delete to authenticated
  using (bucket_id = 'product-images');
