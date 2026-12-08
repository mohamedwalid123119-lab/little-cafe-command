-- Shisha station routing.
--
-- The station belongs to the menu category («شيشة»), not to each product: every
-- product inside that category inherits it. Each order line records the station it
-- was sold for, so the barista queue and the shisha queue read the same orders and
-- show only their own lines. A shisha line needs no acceptance step: the moment the
-- order is sent from the till it is on the shisha screen.
--
-- Nothing here changes money, stock or an existing row's meaning: every existing
-- category and order line keeps the 'barista' station it effectively had before.

alter table public.categories
  add column if not exists station text not null default 'barista';

alter table public.categories drop constraint if exists categories_station_check;
alter table public.categories
  add constraint categories_station_check check (station in ('barista', 'shisha'));

comment on column public.categories.station is
  'Preparation station every product in this category is routed to (barista or shisha).';

alter table public.order_items
  add column if not exists station text not null default 'barista';

alter table public.order_items drop constraint if exists order_items_station_check;
alter table public.order_items
  add constraint order_items_station_check check (station in ('barista', 'shisha'));

comment on column public.order_items.station is
  'Station this line was sold for, copied from its category when the line was written.';

alter table public.orders
  add column if not exists shisha_status text,
  add column if not exists shisha_sent_at timestamptz,
  add column if not exists shisha_ready_at timestamptz;

alter table public.orders drop constraint if exists orders_shisha_status_check;
alter table public.orders
  add constraint orders_shisha_status_check
  check (shisha_status is null or shisha_status in ('sent', 'ready'));

comment on column public.orders.shisha_status is
  'Shisha preparation state for the shisha lines of this order: sent, then ready. Null when the order has no shisha lines.';

create index if not exists orders_shisha_queue_idx
  on public.orders (tenant_id, branch_id, shisha_status)
  where shisha_status is not null;

-- Stamp every new order line with its category's station. The category is the only
-- place an owner chooses a station, so a product never carries its own flag.
create or replace function public.set_order_item_station()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_station text;
begin
  if new.product_id is not null then
    select c.station
      into v_station
      from public.products p
      join public.categories c on c.id = p.category_id
     where p.id = new.product_id;
  end if;
  new.station := coalesce(v_station, new.station, 'barista');
  return new;
end;
$$;

drop trigger if exists trg_set_order_item_station on public.order_items;
create trigger trg_set_order_item_station
  before insert on public.order_items
  for each row execute function public.set_order_item_station();

-- Keep the order's shisha state in step with its lines: a new shisha line puts the
-- order back on the shisha screen (a changed order is prepared again), and removing
-- the last one clears the state entirely.
create or replace function public.sync_order_shisha_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order uuid := coalesce(new.order_id, old.order_id);
  v_has boolean;
begin
  select exists (
    select 1 from public.order_items i
     where i.order_id = v_order and i.station = 'shisha'
  ) into v_has;

  if v_has then
    update public.orders
       set shisha_status = case when tg_op = 'INSERT' then 'sent' else coalesce(shisha_status, 'sent') end,
           shisha_sent_at = case when tg_op = 'INSERT' then now() else coalesce(shisha_sent_at, now()) end,
           shisha_ready_at = case when tg_op = 'INSERT' then null else shisha_ready_at end,
           updated_at = now()
     where id = v_order;
  else
    update public.orders
       set shisha_status = null,
           shisha_sent_at = null,
           shisha_ready_at = null
     where id = v_order and shisha_status is not null;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sync_order_shisha_status on public.order_items;
create trigger trg_sync_order_shisha_status
  after insert or delete on public.order_items
  for each row execute function public.sync_order_shisha_status();

-- «جاهز» on the shisha screen. One press, no acceptance step: the lines were already
-- sent to the station when the till sent the order.
create or replace function public.mark_shisha_order_ready(_order uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_status text;
  v_shisha_status text;
begin
  if v_uid is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;

  select o.tenant_id, o.branch_id, o.status, o.shisha_status
    into v_tenant, v_branch, v_status, v_shisha_status
    from public.orders o
   where o.id = _order and o.deleted_at is null
     for update;
  if not found then raise exception 'الطلب غير موجود'; end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1 from public.memberships m
        where m.tenant_id = v_tenant
          and m.user_id = v_uid
          and m.is_active
          and m.role::text in ('owner', 'manager', 'barista')
          and (m.role::text = 'owner' or m.branch_id is null or m.branch_id = v_branch)
     ) then
    raise exception 'ليس لديك صلاحية تحديث تحضير الشيشة';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_status <> 'pending' or v_shisha_status is null then
    raise exception 'لا توجد أصناف شيشة على هذا الطلب';
  end if;

  update public.orders
     set shisha_status = 'ready', shisha_ready_at = now(), updated_at = now()
   where id = _order;

  insert into public.order_events(tenant_id, branch_id, order_id, actor_id, event_type, details)
  values (v_tenant, v_branch, _order, v_uid, 'shisha_preparation_status_changed',
    jsonb_build_object('from', v_shisha_status, 'to', 'ready'));

  return 'ready';
end;
$$;

-- record_order_print learns the shisha ticket so a printed shisha ticket is audited
-- exactly like a barista ticket. Everything else about it is unchanged.
create or replace function public.record_order_print(_order uuid, _print_kind text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_status text;
  v_payment_status text;
  v_barista_status text;
  v_shisha_status text;
  v_order_number bigint;
  v_count integer;
begin
  if v_uid is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;
  if _print_kind is null or _print_kind not in ('receipt', 'barista_ticket', 'shisha_ticket') then
    raise exception 'نوع الطباعة غير صحيح';
  end if;
  select o.tenant_id, o.branch_id, o.status, o.payment_status, o.barista_status, o.shisha_status, o.order_number
  into v_tenant, v_branch, v_status, v_payment_status, v_barista_status, v_shisha_status, v_order_number
  from public.orders o where o.id = _order and o.deleted_at is null;
  if not found then raise exception 'الطلب غير موجود أو محذوف'; end if;
  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1 from public.memberships m
       where m.tenant_id = v_tenant and m.user_id = v_uid and m.is_active
         and ((_print_kind = 'receipt' and m.role::text in ('owner', 'manager', 'cashier'))
           or (_print_kind = 'barista_ticket' and m.role::text in ('owner', 'manager', 'cashier', 'barista'))
           or (_print_kind = 'shisha_ticket' and m.role::text in ('owner', 'manager', 'barista')))
         and public.has_module(v_tenant, 'pos')
         and (m.role::text = 'owner' or m.branch_id is null or m.branch_id = v_branch)
     ) then raise exception 'ليس لديك صلاحية طباعة مستندات هذا الطلب'; end if;
  if _print_kind = 'receipt' and (v_payment_status <> 'paid' or v_status in ('cancelled', 'refunded')) then
    raise exception 'لا يمكن طباعة فاتورة تحصيل قبل إتمام الدفع';
  end if;
  if _print_kind = 'barista_ticket' and (v_status <> 'pending' or v_barista_status not in ('sent', 'accepted')) then
    raise exception 'تذكرة التحضير متاحة للطلبات المرسلة للباريستا فقط';
  end if;
  if _print_kind = 'shisha_ticket' and (v_status <> 'pending' or v_shisha_status is null) then
    raise exception 'تذكرة الشيشة متاحة للطلبات التي بها أصناف شيشة فقط';
  end if;
  insert into public.order_events(tenant_id, branch_id, order_id, actor_id, event_type, details)
  values (v_tenant, v_branch, _order, v_uid, 'order_print_requested',
    jsonb_build_object('print_kind', _print_kind, 'order_number', v_order_number));
  select count(*)::integer into v_count from public.order_events e
  where e.tenant_id = v_tenant and e.branch_id = v_branch and e.order_id = _order
    and e.event_type = 'order_print_requested' and e.details->>'print_kind' = _print_kind;
  return v_count;
end;
$$;

grant execute on function public.mark_shisha_order_ready(uuid) to authenticated;
