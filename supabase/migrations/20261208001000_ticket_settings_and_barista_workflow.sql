-- Ticket printing settings and paid-order barista workflow fixes.
-- Safe to re-run: functions are replaced, the table/indexes are conditional,
-- and policies are recreated by name.

create or replace function public.record_order_print(
  _order uuid,
  _print_kind text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_status text;
  v_payment_status text;
  v_barista_status text;
  v_order_number bigint;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if _print_kind is null or _print_kind not in ('receipt', 'barista_ticket') then
    raise exception 'نوع الطباعة غير صحيح';
  end if;

  select
    o.tenant_id,
    o.branch_id,
    o.status,
    o.payment_status,
    o.barista_status,
    o.order_number
  into
    v_tenant,
    v_branch,
    v_status,
    v_payment_status,
    v_barista_status,
    v_order_number
  from public.orders o
  where o.id = _order
    and o.deleted_at is null;

  if not found then
    raise exception 'الطلب غير موجود أو محذوف';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1
       from public.memberships m
       where m.tenant_id = v_tenant
         and m.user_id = v_uid
         and m.is_active
         and (
           (_print_kind = 'receipt' and m.role::text in ('owner', 'manager', 'cashier'))
           or (_print_kind = 'barista_ticket' and m.role::text in ('owner', 'manager', 'cashier', 'barista'))
         )
         and public.has_module(v_tenant, 'pos')
         and (
           m.role::text = 'owner'
           or m.branch_id is null
           or m.branch_id = v_branch
         )
     ) then
    raise exception 'ليس لديك صلاحية طباعة مستندات هذا الطلب';
  end if;

  -- Receipt rules remain unchanged.
  if _print_kind = 'receipt'
     and (v_status <> 'completed' or v_payment_status <> 'paid') then
    raise exception 'لا يمكن طباعة فاتورة تحصيل قبل إتمام الدفع';
  end if;

  -- Barista ticket rules intentionally do not depend on payment status.
  if _print_kind = 'barista_ticket'
     and (
       v_status <> 'pending'
       or v_barista_status not in ('sent', 'accepted')
     ) then
    raise exception 'تذكرة التحضير متاحة للطلبات المرسلة للباريستا فقط';
  end if;

  insert into public.order_events (
    tenant_id, branch_id, order_id, actor_id, event_type, details
  )
  values (
    v_tenant, v_branch, _order, v_uid, 'order_print_requested',
    jsonb_build_object('print_kind', _print_kind, 'order_number', v_order_number)
  );

  select count(*)::integer
  into v_count
  from public.order_events e
  where e.tenant_id = v_tenant
    and e.branch_id = v_branch
    and e.order_id = _order
    and e.event_type = 'order_print_requested'
    and e.details ->> 'print_kind' = _print_kind;

  return v_count;
end;
$function$;

revoke execute on function public.record_order_print(uuid, text) from public, anon;
grant execute on function public.record_order_print(uuid, text) to authenticated;

create or replace function public.mark_barista_order_ready(_order uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_status text;
  v_barista_status text;
  v_preparation_status text;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select
    o.tenant_id,
    o.branch_id,
    o.status,
    o.barista_status,
    o.barista_preparation_status
  into
    v_tenant,
    v_branch,
    v_status,
    v_barista_status,
    v_preparation_status
  from public.orders o
  where o.id = _order
    and o.deleted_at is null
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1
       from public.memberships m
       where m.tenant_id = v_tenant
         and m.user_id = v_uid
         and m.is_active
         and m.role::text in ('owner', 'manager', 'cashier', 'barista')
         and (
           m.role::text = 'owner'
           or m.branch_id is null
           or m.branch_id = v_branch
         )
     ) then
    raise exception 'ليس لديك صلاحية تحديث حالة التحضير';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_status <> 'pending' or v_barista_status not in ('sent', 'accepted') then
    raise exception 'لا يمكن إنهاء تحضير هذا الطلب في حالته الحالية';
  end if;

  -- Separate updates are required because the existing trigger maps
  -- barista_status='accepted' to preparation_status='preparing'.
  if v_barista_status = 'sent' then
    update public.orders
    set barista_status = 'accepted',
        barista_responded_at = now(),
        updated_at = now()
    where id = _order;
  end if;

  update public.orders
  set barista_preparation_status = 'ready',
      barista_preparation_updated_at = now(),
      updated_at = now()
  where id = _order;

  insert into public.order_events (
    tenant_id, branch_id, order_id, actor_id, event_type, details
  )
  values (
    v_tenant, v_branch, _order, v_uid,
    'barista_preparation_status_changed',
    jsonb_build_object(
      'from', v_preparation_status,
      'to', 'ready',
      'accepted_from', case when v_barista_status = 'sent' then 'sent' else null end
    )
  );

  return 'ready';
end;
$function$;

revoke execute on function public.mark_barista_order_ready(uuid) from public, anon;
grant execute on function public.mark_barista_order_ready(uuid) to authenticated;

create table if not exists public.ticket_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid default null,
  show_notes boolean not null default true,
  show_prices boolean not null default false,
  font_size text not null default 'medium'
    constraint ticket_settings_font_size_check check (font_size in ('small', 'medium', 'large')),
  -- Empty header_name means use the cafe name already supplied by the app.
  header_name text not null default '',
  header_branch text not null default '',
  header_phone text not null default '',
  header_address text not null default '',
  footer_text text not null default 'يرجى مراجعة الأصناف والملاحظات قبل التجهيز',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ticket_settings_branch_tenant_fkey
    foreign key (branch_id, tenant_id)
    references public.branches(id, tenant_id)
    on delete cascade
);

create unique index if not exists ticket_settings_tenant_default_uidx
  on public.ticket_settings (tenant_id)
  where branch_id is null;

create unique index if not exists ticket_settings_tenant_branch_uidx
  on public.ticket_settings (tenant_id, branch_id)
  where branch_id is not null;

alter table public.ticket_settings enable row level security;
revoke all on public.ticket_settings from public, anon;
grant select, insert, update, delete on public.ticket_settings to authenticated;

drop policy if exists ticket_settings_select on public.ticket_settings;
create policy ticket_settings_select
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

comment on table public.ticket_settings is
  'Tenant-wide default and optional branch-specific barista ticket print settings.';
comment on column public.ticket_settings.header_name is
  'Empty means retain the existing cafe name supplied by the application.';
comment on column public.ticket_settings.show_notes is
  'Defaults true to preserve current item and order note visibility.';
comment on column public.ticket_settings.show_prices is
  'Defaults false to preserve the current barista ticket layout without prices.';
comment on column public.ticket_settings.footer_text is
  'Defaults to the current Arabic barista ticket footer.';
