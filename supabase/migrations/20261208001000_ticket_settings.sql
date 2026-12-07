-- Ticket settings: what the printed ticket carries, set per branch with the tenant
-- row as the fallback (branch_id null). Every column is defaulted so an empty table
-- prints exactly what the ticket prints today: no prices on the prep ticket, notes
-- only when the order has one, cafe name in the header, the built-in footer line.
begin;

create table if not exists public.ticket_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  show_notes boolean not null default true,
  show_prices boolean not null default false,
  font_size text not null default 'medium'
    check (font_size in ('small', 'medium', 'large')),
  header_name boolean not null default true,
  header_branch boolean not null default false,
  header_phone boolean not null default false,
  header_address boolean not null default false,
  footer_text text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create unique index if not exists ticket_settings_tenant_branch_key
  on public.ticket_settings (
    tenant_id,
    coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

alter table public.ticket_settings enable row level security;
revoke all on public.ticket_settings from public, anon;
grant select, insert, update, delete on public.ticket_settings to authenticated;

drop policy if exists ticket_settings_read on public.ticket_settings;
create policy ticket_settings_read
on public.ticket_settings for select to authenticated
using (public.can_write(tenant_id, 'settings'));

drop policy if exists ticket_settings_insert on public.ticket_settings;
create policy ticket_settings_insert
on public.ticket_settings for insert to authenticated
with check (public.can_write(tenant_id, 'settings'));

drop policy if exists ticket_settings_update on public.ticket_settings;
create policy ticket_settings_update
on public.ticket_settings for update to authenticated
using (public.can_write(tenant_id, 'settings'))
with check (public.can_write(tenant_id, 'settings'));

drop policy if exists ticket_settings_delete on public.ticket_settings;
create policy ticket_settings_delete
on public.ticket_settings for delete to authenticated
using (public.can_write(tenant_id, 'settings'));

commit;
