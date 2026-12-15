-- One open ticket per table, and the kitchen still gets one paper per round.
--
-- The cafe's rule: a table number that is already open cannot be opened again as
-- a second ticket. Additions go onto the open ticket, so the guest keeps one bill
-- number and one total, and the table settles as one. The bar still has to hear
-- only about what is new, so every line carries the round it arrived in, and the
-- stations print and close a round at a time.
--
-- Migration 20261201220000_multi_ticket_table_settlement deliberately allowed
-- several unpaid tickets per table so a table could be settled atomically. That
-- is reversed here at the cafe's request; tables that already carry more than one
-- open ticket keep them (the guard below refuses to create the unique index while
-- any exist) and new additions land on the oldest open ticket.

begin;

-- 1. Rounds on the lines ------------------------------------------------------

alter table public.order_items
  add column if not exists round_no integer not null default 1,
  add column if not exists sent_to_barista_at timestamptz,
  add column if not exists barista_ready_at timestamptz;

comment on column public.order_items.round_no is
  'الطلبية الفرعية اللي الصنف اتحط فيها: ١ أول طلب، ٢ الزيادة اللي بعده، وهكذا.';
comment on column public.order_items.sent_to_barista_at is
  'وقت ما الصنف ده اتبعت للمحطة. الأصناف اللي بعده NULL هي الجديدة اللي لسه هتطبع.';
comment on column public.order_items.barista_ready_at is
  'وقت ما المحطة خلصت الصنف ده. الطلبية الفرعية تبقى جاهزة لما كل أصنافها تخلص.';

-- Existing lines belong to the first round, and are already sent if their order
-- was sent, so a running ticket does not reprint its history on the next round.
update public.order_items oi
set sent_to_barista_at = coalesce(o.sent_to_barista_at, o.created_at),
    barista_ready_at = case
      when o.barista_preparation_status = 'ready' then coalesce(o.sent_to_barista_at, o.created_at)
      else null
    end
from public.orders o
where oi.order_id = o.id
  and oi.sent_to_barista_at is null;

create index if not exists idx_order_items_round
  on public.order_items (order_id, round_no);

-- 2. Opening a table ----------------------------------------------------------
-- Same signature plus `_append`. Without `_append`, a table that already has an
-- open ticket is refused with the ticket's number and total in the error detail,
-- so the till can ask the cashier whether to add to it instead of guessing.

create or replace function public.create_draft_order(
  _tenant uuid,
  _branch uuid,
  _items jsonb,
  _order_type text default 'dine_in',
  _table_label text default null,
  _discount numeric default 0,
  _notes text default null,
  _append boolean default false
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_session uuid;
  v_t public.tenants%rowtype;
  v_order uuid;
  v_running public.orders%rowtype;
  v_next_round integer := 1;
  v_sub numeric := 0;
  v_disc numeric := 0;
  v_tax numeric := 0;
  v_service numeric := 0;
  v_total numeric := 0;
  v_ticket_sub numeric := 0;
  v_item record;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if not public.platform_admin_has_operational_support_session(_tenant)
     and not public.can_write(_tenant, 'pos') then
    raise exception 'ليس لديك صلاحية نقطة البيع';
  end if;

  if not public.platform_admin_has_operational_support_session(_tenant)
     and not exists (
    select 1
    from public.memberships m
    where m.tenant_id = _tenant
      and m.user_id = v_uid
      and m.is_active
      and m.role::text in ('owner', 'manager', 'cashier', 'captain')
      and (
        m.role::text = 'owner'
        or m.branch_id is null
        or m.branch_id = _branch
      )
  ) then
    raise exception 'ليس لديك صلاحية فتح طلب في هذا الفرع';
  end if;

  if not exists (
    select 1
    from public.branches b
    where b.id = _branch
      and b.tenant_id = _tenant
      and b.is_active
  ) then
    raise exception 'الفرع غير موجود أو غير نشط';
  end if;

  if coalesce(_order_type, '') not in ('dine_in', 'takeaway', 'delivery') then
    raise exception 'نوع الطلب غير صحيح';
  end if;

  if _order_type = 'dine_in'
     and nullif(trim(coalesce(_table_label, '')), '') is null then
    raise exception 'يجب تحديد رقم الطاولة';
  end if;

  -- Serialize every writer on the same table before looking for its open ticket,
  -- so two devices adding at the same moment cannot both decide there is none.
  if _order_type = 'dine_in' then
    perform pg_advisory_xact_lock(
      hashtextextended(
        _tenant::text || ':' || _branch::text || ':' ||
        public.normalize_table_label(_table_label),
        0
      )
    );
  end if;

  if _table_label is not null and char_length(trim(_table_label)) > 80 then
    raise exception 'اسم الطاولة أو الطلب طويل جداً';
  end if;

  if _notes is not null and char_length(_notes) > 500 then
    raise exception 'ملاحظات الطلب تتجاوز 500 حرف';
  end if;

  if _items is null
     or jsonb_typeof(_items) <> 'array'
     or jsonb_array_length(_items) = 0 then
    raise exception 'أضف صنفاً واحداً على الأقل';
  end if;

  if jsonb_array_length(_items) > 100 then
    raise exception 'عدد أصناف الطلب كبير جداً';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(_items)
      as x(variant_id uuid, quantity numeric, notes text)
    group by x.variant_id
    having count(*) > 1
  ) then
    raise exception 'يوجد صنف مكرر في بيانات الطلب';
  end if;

  select cs.id
  into v_session
  from public.cash_sessions cs
  where cs.tenant_id = _tenant
    and cs.branch_id = _branch
    and cs.status = 'open'
  order by cs.opened_at desc
  limit 1
  for update;

  if v_session is null then
    raise exception 'افتح وردية أولاً قبل تسجيل الطلب';
  end if;

  select t.*
  into v_t
  from public.tenants t
  where t.id = _tenant;

  if not found then
    raise exception 'بيانات الكافيه غير موجودة';
  end if;

  -- The table's open ticket, if it has one. Only a ticket on this same open shift
  -- can be added to: money collected on a closed shift cannot be reopened.
  if _order_type = 'dine_in' then
    select o.*
    into v_running
    from public.orders o
    where o.tenant_id = _tenant
      and o.branch_id = _branch
      and o.order_type = 'dine_in'
      and o.status in ('draft', 'pending')
      and o.payment_status = 'unpaid'
      and o.deleted_at is null
      and o.cash_session_id = v_session
      and public.normalize_table_label(o.table_label) = public.normalize_table_label(_table_label)
    order by o.created_at, o.id
    limit 1
    for update;

    if found then
      if not coalesce(_append, false) then
        raise exception 'الطاولة % عليها فاتورة مفتوحة رقم % بمبلغ % %. اقفلها الأول أو زوّد على نفس الفاتورة.',
          btrim(_table_label), v_running.order_number, v_running.total, v_t.currency
          using detail = jsonb_build_object(
            'code', 'open_table_ticket',
            'order_id', v_running.id,
            'order_number', v_running.order_number,
            'total', v_running.total,
            'table_label', btrim(_table_label)
          )::text,
          hint = 'أعد الإرسال مع _append = true للزيادة على نفس الفاتورة.';
      end if;
      v_order := v_running.id;
      select coalesce(max(oi.round_no), 0) + 1
        into v_next_round
      from public.order_items oi
      where oi.order_id = v_order
        and oi.tenant_id = _tenant;
    end if;
  end if;

  for v_item in
    select
      x.variant_id,
      x.quantity,
      x.notes,
      v.selling_price,
      p.name as product_name
    from jsonb_to_recordset(_items)
      as x(variant_id uuid, quantity numeric, notes text)
    left join public.product_variants v
      on v.id = x.variant_id
      and v.tenant_id = _tenant
      and v.is_active
    left join public.products p
      on p.id = v.product_id
      and p.tenant_id = _tenant
      and p.is_active
  loop
    if v_item.variant_id is null or v_item.product_name is null then
      raise exception 'يوجد منتج غير متاح للبيع';
    end if;

    if v_item.quantity is null
       or v_item.quantity <= 0
       or v_item.quantity > 1000 then
      raise exception 'كمية أحد الأصناف غير صحيحة';
    end if;

    if v_item.notes is not null and char_length(v_item.notes) > 300 then
      raise exception 'ملاحظة الصنف تتجاوز 300 حرف';
    end if;

    v_sub := v_sub + round(v_item.quantity * v_item.selling_price, 2);
  end loop;

  -- Adding to an open ticket: the new lines join it as the next round, and the
  -- ticket's totals are recomputed from every line it holds, so the guest keeps
  -- one number and one total.
  if v_order is not null then
    insert into public.order_items (
      tenant_id,
      order_id,
      product_id,
      variant_id,
      product_name,
      quantity,
      unit_price,
      unit_cost,
      notes,
      round_no
    )
    select
      _tenant,
      v_order,
      p.id,
      v.id,
      left(
        p.name ||
        case
          when v.name is not null
            and v.name <> ''
            and v.name <> p.name
          then ' - ' || v.name
          else ''
        end,
        200
      ),
      x.quantity,
      v.selling_price,
      r.cost_per_portion,
      nullif(left(trim(coalesce(x.notes, '')), 300), ''),
      v_next_round
    from jsonb_to_recordset(_items)
      as x(variant_id uuid, quantity numeric, notes text)
    join public.product_variants v
      on v.id = x.variant_id
      and v.tenant_id = _tenant
      and v.is_active
    join public.products p
      on p.id = v.product_id
      and p.tenant_id = _tenant
      and p.is_active
    left join public.recipes r
      on r.id = v.recipe_id
      and r.tenant_id = _tenant;

    select coalesce(sum(round(oi.quantity * oi.unit_price, 2)), 0)
      into v_ticket_sub
    from public.order_items oi
    where oi.order_id = v_order
      and oi.tenant_id = _tenant;

    v_disc := least(greatest(coalesce(v_running.discount, 0) + coalesce(_discount, 0), 0), v_ticket_sub);
    v_service := round((v_ticket_sub - v_disc) * coalesce(v_t.service_percent, 0) / 100, 2);

    if coalesce(v_t.prices_include_vat, false) then
      v_total := v_ticket_sub - v_disc + v_service;
      v_tax := case
        when coalesce(v_t.vat_percent, 0) > 0 then round(v_total - v_total / (1 + v_t.vat_percent / 100), 2)
        else 0
      end;
    else
      v_tax := round((v_ticket_sub - v_disc + v_service) * coalesce(v_t.vat_percent, 0) / 100, 2);
      v_total := v_ticket_sub - v_disc + v_service + v_tax;
    end if;

    update public.orders
    set subtotal = v_ticket_sub,
        discount = v_disc,
        tax = v_tax,
        service = v_service,
        total = v_total,
        -- A round that arrives after the bar said "ready" puts the ticket back on
        -- the station, and the same for shisha, so nothing waits silently.
        barista_preparation_status = case
          when barista_preparation_status = 'ready' then 'preparing'
          else barista_preparation_status
        end,
        shisha_status = case
          when shisha_status = 'ready' then 'sent'
          else shisha_status
        end,
        updated_at = now()
    where id = v_order
      and tenant_id = _tenant;

    return v_order;
  end if;

  v_disc := least(greatest(coalesce(_discount, 0), 0), v_sub);

  -- A service charge is taken on what the guest actually pays for the items
  -- (subtotal after discount). VAT is then charged on the items plus the service,
  -- so the tax base and the total always agree with the printed bill.
  v_service := round(
    (v_sub - v_disc) * coalesce(v_t.service_percent, 0) / 100,
    2
  );

  if coalesce(v_t.prices_include_vat, false) then
    v_total := v_sub - v_disc + v_service;
    if coalesce(v_t.vat_percent, 0) > 0 then
      v_tax := round(
        v_total - v_total / (1 + v_t.vat_percent / 100),
        2
      );
    end if;
  else
    v_tax := round(
      (v_sub - v_disc + v_service) * v_t.vat_percent / 100,
      2
    );
    v_total := v_sub - v_disc + v_service + v_tax;
  end if;

  insert into public.orders (
    tenant_id,
    branch_id,
    cash_session_id,
    order_type,
    status,
    subtotal,
    discount,
    tax,
    service,
    total,
    payment_method,
    notes,
    created_by,
    payment_status,
    paid_at,
    table_label,
    barista_status
  )
  values (
    _tenant,
    _branch,
    v_session,
    _order_type,
    'pending',
    v_sub,
    v_disc,
    v_tax,
    v_service,
    v_total,
    null,
    nullif(trim(coalesce(_notes, '')), ''),
    v_uid,
    'unpaid',
    null,
    nullif(trim(coalesce(_table_label, '')), ''),
    'not_sent'
  )
  returning id into v_order;

  insert into public.order_items (
    tenant_id,
    order_id,
    product_id,
    variant_id,
    product_name,
    quantity,
    unit_price,
    unit_cost,
    notes,
    round_no
  )
  select
    _tenant,
    v_order,
    p.id,
    v.id,
    left(
      p.name ||
      case
        when v.name is not null
          and v.name <> ''
          and v.name <> p.name
        then ' - ' || v.name
        else ''
      end,
      200
    ),
    x.quantity,
    v.selling_price,
    r.cost_per_portion,
    nullif(left(trim(coalesce(x.notes, '')), 300), ''),
    1
  from jsonb_to_recordset(_items)
    as x(variant_id uuid, quantity numeric, notes text)
  join public.product_variants v
    on v.id = x.variant_id
    and v.tenant_id = _tenant
    and v.is_active
  join public.products p
    on p.id = v.product_id
    and p.tenant_id = _tenant
    and p.is_active
  left join public.recipes r
    on r.id = v.recipe_id
    and r.tenant_id = _tenant;

  -- No inventory movement before payment.
  return v_order;
end;
$function$;

revoke all on function public.create_draft_order(uuid, uuid, jsonb, text, text, numeric, text, boolean) from public, anon;
grant execute on function public.create_draft_order(uuid, uuid, jsonb, text, text, numeric, text, boolean) to authenticated;

-- 3. Sending a round ----------------------------------------------------------
-- A ticket that is already on the station accepts a new round: only the lines
-- that have never been sent are released, and the call hands them back so the
-- station prints exactly those.

drop function if exists public.send_order_to_barista(uuid);

create or replace function public.send_order_to_barista(_order uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select o.*
  into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not public.can_write(v_order.tenant_id, 'pos') then
    raise exception 'ليس لديك صلاحية نقطة البيع';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not exists (
    select 1
    from public.memberships m
    where m.tenant_id = v_order.tenant_id
      and m.user_id = v_uid
      and m.is_active
      and m.role::text in ('owner', 'manager', 'cashier', 'captain')
      and (
        m.role::text = 'owner'
        or m.branch_id is null
        or m.branch_id = v_order.branch_id
      )
  ) then
    raise exception 'ليس لديك صلاحية إرسال هذا الطلب';
  end if;

  if v_order.order_source = 'qr' and v_order.online_order_status is distinct from 'sent' then
    raise exception 'يجب إرسال طلب الأونلاين للباريستا من شاشة الكاشير أولاً';
  end if;

  if v_order.status <> 'pending'
     or v_order.payment_status is distinct from 'unpaid' then
    raise exception 'لا يمكن إرسال طلب مغلق أو مدفوع';
  end if;

  if not exists (
    select 1
    from public.order_items oi
    where oi.order_id = _order
      and oi.tenant_id = v_order.tenant_id
  ) then
    raise exception 'لا يمكن إرسال طلب بدون أصناف';
  end if;

  if not exists (
    select 1
    from public.order_items oi
    where oi.order_id = _order
      and oi.tenant_id = v_order.tenant_id
      and oi.sent_to_barista_at is null
  ) then
    raise exception 'مفيش أصناف جديدة تتبعت للباريستا';
  end if;

  with released as (
    update public.order_items oi
    set sent_to_barista_at = now()
    where oi.order_id = _order
      and oi.tenant_id = v_order.tenant_id
      and oi.sent_to_barista_at is null
    returning oi.id, oi.round_no, oi.variant_id, oi.product_name, oi.quantity,
              oi.unit_price, oi.line_total, oi.notes, oi.station
  )
  select coalesce(jsonb_agg(to_jsonb(released) order by released.round_no, released.id), '[]'::jsonb)
    into v_items
  from released;

  update public.orders
  set
    barista_status = 'sent',
    sent_to_barista_at = now(),
    barista_rejection_reason = null,
    barista_responded_at = null,
    barista_preparation_status = case
      when barista_preparation_status = 'ready' then 'preparing'
      else barista_preparation_status
    end,
    shisha_status = case
      when shisha_status = 'ready' then 'sent'
      else shisha_status
    end,
    updated_at = now()
  where id = _order
    and tenant_id = v_order.tenant_id;

  return jsonb_build_object(
    'order_id', _order,
    'order_number', v_order.order_number,
    'round', (
      select coalesce(max(oi.round_no), 1)
      from public.order_items oi
      where oi.order_id = _order
    ),
    'items', v_items
  );
end;
$function$;

revoke all on function public.send_order_to_barista(uuid) from public, anon;
grant execute on function public.send_order_to_barista(uuid) to authenticated;

-- 4. A round is ready ---------------------------------------------------------

create or replace function public.mark_barista_round_ready(_order uuid, _round integer default null)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_round integer := _round;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select o.* into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not exists (
    select 1
    from public.memberships m
    where m.tenant_id = v_order.tenant_id
      and m.user_id = v_uid
      and m.is_active
      and m.role::text in ('owner', 'manager', 'cashier', 'barista')
      and (
        m.role::text = 'owner'
        or m.branch_id is null
        or m.branch_id = v_order.branch_id
      )
  ) then
    raise exception 'ليس لديك صلاحية تحديث تحضير هذا الطلب';
  end if;

  if v_round is null then
    select coalesce(max(oi.round_no), 1)
      into v_round
    from public.order_items oi
    where oi.order_id = _order
      and oi.barista_ready_at is null;
  end if;

  update public.order_items
  set barista_ready_at = now()
  where order_id = _order
    and tenant_id = v_order.tenant_id
    and round_no = v_round
    and barista_ready_at is null;

  -- The ticket is ready for the cashier only when every round on it is done.
  if not exists (
    select 1
    from public.order_items oi
    where oi.order_id = _order
      and oi.tenant_id = v_order.tenant_id
      and oi.barista_ready_at is null
  ) then
    update public.orders
    set barista_status = 'accepted',
        barista_preparation_status = 'ready',
        barista_responded_at = coalesce(barista_responded_at, now()),
        updated_at = now()
    where id = _order
      and tenant_id = v_order.tenant_id;
  else
    update public.orders
    set barista_status = 'accepted',
        barista_preparation_status = 'preparing',
        barista_responded_at = coalesce(barista_responded_at, now()),
        updated_at = now()
    where id = _order
      and tenant_id = v_order.tenant_id;
  end if;
end;
$function$;

revoke all on function public.mark_barista_round_ready(uuid, integer) from public, anon;
grant execute on function public.mark_barista_round_ready(uuid, integer) to authenticated;

-- 4b. A shisha round is ready ------------------------------------------------
-- The shisha station works the same rounds, on its own status column.

create or replace function public.mark_shisha_round_ready(_order uuid, _round integer default null)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_round integer := _round;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select o.* into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not exists (
    select 1
    from public.memberships m
    where m.tenant_id = v_order.tenant_id
      and m.user_id = v_uid
      and m.is_active
      and m.role::text in ('owner', 'manager', 'cashier', 'shisha')
      and (
        m.role::text = 'owner'
        or m.branch_id is null
        or m.branch_id = v_order.branch_id
      )
  ) then
    raise exception 'ليس لديك صلاحية تحديث تحضير هذا الطلب';
  end if;

  if v_round is null then
    select coalesce(max(oi.round_no), 1)
      into v_round
    from public.order_items oi
    where oi.order_id = _order
      and oi.station = 'shisha'
      and oi.barista_ready_at is null;
  end if;

  update public.order_items
  set barista_ready_at = now()
  where order_id = _order
    and tenant_id = v_order.tenant_id
    and station = 'shisha'
    and round_no = v_round
    and barista_ready_at is null;

  update public.orders
  set shisha_status = case
        when exists (
          select 1 from public.order_items oi
          where oi.order_id = _order
            and oi.tenant_id = v_order.tenant_id
            and oi.station = 'shisha'
            and oi.barista_ready_at is null
        ) then 'sent'
        else 'ready'
      end,
      updated_at = now()
  where id = _order
    and tenant_id = v_order.tenant_id;
end;
$function$;

revoke all on function public.mark_shisha_round_ready(uuid, integer) from public, anon;
grant execute on function public.mark_shisha_round_ready(uuid, integer) to authenticated;

-- 5. Printing a round, not the whole ticket -----------------------------------
-- The print claim is per round, so a second round on the same ticket prints once
-- instead of looking like a station that already claimed the paper.

create or replace function public.record_order_print(
  _order uuid,
  _print_kind text,
  _round integer default null
)
returns integer
language plpgsql
security definer
set search_path to ''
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
  if v_uid is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;
  if _print_kind is null or _print_kind not in ('receipt', 'barista_ticket', 'shisha_ticket', 'customer_bill') then
    raise exception 'نوع الطباعة غير صحيح';
  end if;
  select o.tenant_id,o.branch_id,o.status,o.payment_status,o.barista_status,o.order_number
  into v_tenant,v_branch,v_status,v_payment_status,v_barista_status,v_order_number
  from public.orders o where o.id = _order and o.deleted_at is null;
  if not found then raise exception 'الطلب غير موجود أو محذوف'; end if;
  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1 from public.memberships m
       where m.tenant_id=v_tenant and m.user_id=v_uid and m.is_active
         and ((_print_kind='receipt' and m.role::text in ('owner','manager','cashier'))
           or (_print_kind in ('barista_ticket','shisha_ticket') and m.role::text in ('owner','manager','cashier','barista','shisha'))
           or (_print_kind='customer_bill' and m.role::text in ('owner','manager','cashier','captain')))
         and public.has_module(v_tenant,'pos')
         and (m.role::text='owner' or m.branch_id is null or m.branch_id=v_branch)
     ) then raise exception 'ليس لديك صلاحية طباعة مستندات هذا الطلب'; end if;
  if _print_kind='receipt' and (v_payment_status<>'paid' or v_status in ('cancelled','refunded')) then
    raise exception 'لا يمكن طباعة فاتورة تحصيل قبل إتمام الدفع';
  end if;
  if _print_kind='barista_ticket' and (v_status<>'pending' or v_barista_status not in ('sent','accepted')) then
    raise exception 'تذكرة التحضير متاحة للطلبات المرسلة للباريستا فقط';
  end if;
  insert into public.order_events(tenant_id,branch_id,order_id,actor_id,event_type,details)
  values(v_tenant,v_branch,_order,v_uid,'order_print_requested',
    jsonb_build_object('print_kind',_print_kind,'order_number',v_order_number,'round',_round));
  select count(*)::integer into v_count from public.order_events e
  where e.tenant_id=v_tenant and e.branch_id=v_branch and e.order_id=_order
    and e.event_type='order_print_requested'
    and e.details->>'print_kind'=_print_kind
    and coalesce(e.details->>'round','') = coalesce(_round::text,'');
  return v_count;
end;
$function$;

revoke execute on function public.record_order_print(uuid, text, integer) from public, anon;
grant execute on function public.record_order_print(uuid, text, integer) to authenticated;

-- 6. One open ticket per table, once the data allows it -----------------------
-- The cafe's rule enforced by the database as well as by the function above. A
-- table that still carries several open tickets (from before this rule) keeps
-- them: the index is skipped and reported instead of failing the migration.

do $guard$
declare
  v_dupes integer;
begin
  select count(*) into v_dupes from (
    select 1
    from public.orders
    where order_type = 'dine_in'
      and status in ('draft', 'pending')
      and payment_status = 'unpaid'
      and deleted_at is null
      and table_label is not null
      and btrim(table_label) <> ''
    group by tenant_id, branch_id, public.normalize_table_label(table_label)
    having count(*) > 1
  ) duplicated;

  if v_dupes > 0 then
    raise notice 'skipped uq_orders_one_open_dine_in_ticket: % table(s) still carry more than one open ticket', v_dupes;
  else
    create unique index if not exists uq_orders_one_open_dine_in_ticket
      on public.orders (tenant_id, branch_id, public.normalize_table_label(table_label))
      where order_type = 'dine_in'
        and status in ('draft', 'pending')
        and payment_status = 'unpaid'
        and deleted_at is null
        and table_label is not null
        and btrim(table_label) <> '';
  end if;
end
$guard$;

commit;
