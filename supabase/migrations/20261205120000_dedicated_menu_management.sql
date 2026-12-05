begin;

alter table public.products
  add column if not exists menu_enabled boolean not null default true;
alter table public.categories
  add column if not exists menu_enabled boolean not null default true;

create table if not exists public.tenant_menu_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  template_key text not null default 'classic'
    check (template_key in ('classic','premium','minimal','editorial')),
  ordering_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.tenant_menu_settings enable row level security;
revoke all on public.tenant_menu_settings from public, anon;
grant select, insert, update on public.tenant_menu_settings to authenticated;

drop policy if exists tenant_menu_settings_read on public.tenant_menu_settings;
create policy tenant_menu_settings_read
on public.tenant_menu_settings for select to authenticated
using (public.is_tenant_member(tenant_id));

drop policy if exists tenant_menu_settings_insert on public.tenant_menu_settings;
create policy tenant_menu_settings_insert
on public.tenant_menu_settings for insert to authenticated
with check (public.can_write(tenant_id, 'settings'));

drop policy if exists tenant_menu_settings_update on public.tenant_menu_settings;
create policy tenant_menu_settings_update
on public.tenant_menu_settings for update to authenticated
using (public.can_write(tenant_id, 'settings'))
with check (public.can_write(tenant_id, 'settings'));

-- Keep the existing public menu/order RPC logic and only add the menu-specific
-- visibility predicate. POS availability remains controlled by is_active.
do $$
declare
  v_def text;
begin
  select pg_get_functiondef('public.get_public_menu(uuid)'::regprocedure) into v_def;
  v_def := replace(v_def,
    'and p.is_active' || chr(10) || '        and p.deleted_at is null',
    'and p.is_active' || chr(10) || '        and p.menu_enabled' || chr(10) || '        and p.deleted_at is null');
  v_def := replace(v_def,
    'and c.is_active' || chr(10) || '        and c.deleted_at is null',
    'and c.is_active' || chr(10) || '        and c.menu_enabled' || chr(10) || '        and c.deleted_at is null');
  v_def := replace(v_def,
    'and (p.category_id is null or (c.is_active and c.deleted_at is null))',
    'and (p.category_id is null or (c.is_active and c.menu_enabled and c.deleted_at is null))');
  v_def := replace(v_def,
    '''currency'', v_currency,',
    '''currency'', v_currency,');
  execute v_def;
end $$;

do $$
declare
  v_def text;
begin
  select pg_get_functiondef('public.submit_public_menu_order(uuid,jsonb,text)'::regprocedure) into v_def;
  v_def := replace(v_def,
    'and p.is_active' || chr(10) || '      and p.deleted_at is null',
    'and p.is_active' || chr(10) || '      and p.menu_enabled' || chr(10) || '      and p.deleted_at is null');
  v_def := replace(v_def,
    'and (p.category_id is null or (c.is_active and c.deleted_at is null))',
    'and (p.category_id is null or (c.is_active and c.menu_enabled and c.deleted_at is null))');
  execute v_def;
end $$;

commit;
