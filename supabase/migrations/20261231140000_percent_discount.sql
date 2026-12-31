-- Little Cafe Command
-- Discount by percentage, next to the fixed discount in pounds.
--
--   percent discount = round(subtotal * percent / 100, 2), never above the subtotal
--   service          = (subtotal - discount) * service_percent / 100
--   VAT              = on (subtotal - discount) + service, exactly as before
--
-- The fixed discount keeps its own rules untouched: it is still read as the amount
-- the cashier typed, still capped at the subtotal, and still adds to what an open
-- table's bill already carries when a round is added to it.
--
-- A percentage is stored on the bill (orders.discount_percent) so the printed
-- invoice, the shift close report and a reprint all say which kind of discount it
-- was. The database is the one that validates it: a percentage below 0 or above
-- 100 is refused, not quietly capped.
--
-- Rollback:
--   alter table public.orders drop constraint if exists orders_discount_percent_range;
--   alter table public.orders drop column if exists discount_percent;
--   and re-create the four functions from their previous definitions
--   (20261211000000_service_charge.sql, 20261216003000_carried_bill_stays_payable.sql
--    and the current remove_order_item / shift payload bodies). Dropping the column
--   is safe: the bills keep the money they were paid with in orders.discount.

begin;

alter table public.orders
  add column if not exists discount_percent numeric(5,2);

comment on column public.orders.discount_percent is
  'The percentage the discount was taken as, on a bill discounted by percentage. Empty on a fixed-amount discount.';

alter table public.orders
  drop constraint if exists orders_discount_percent_range;

alter table public.orders
  add constraint orders_discount_percent_range
  check (discount_percent is null or (discount_percent > 0 and discount_percent <= 100));

-- The signatures grow one optional argument, so the old ones have to go: an
-- overload would leave two functions and the call would be ambiguous.
drop function if exists public.create_sale(uuid, uuid, jsonb, text, text, numeric, text);
drop function if exists public.create_draft_order(uuid, uuid, jsonb, text, text, numeric, text, boolean, uuid);
drop function if exists public.update_draft_order(uuid, jsonb, text, text, numeric, text);
drop function if exists public.update_draft_order_internal(uuid, jsonb, text, text, numeric, text);

CREATE OR REPLACE FUNCTION public.create_sale(_tenant uuid, _branch uuid, _items jsonb, _payment_method text DEFAULT 'cash'::text, _order_type text DEFAULT 'dine_in'::text, _discount numeric DEFAULT 0, _notes text DEFAULT NULL::text, _discount_percent numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_t public.tenants%rowtype;
  v_session uuid;
  v_order uuid;
  v_number bigint;
  v_sub numeric := 0;
  v_disc numeric;
  v_tax numeric;
  v_service numeric := 0;
  v_total numeric;
  it record;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if not public.platform_admin_has_operational_support_session(_tenant)
     and not public.can_write(_tenant, 'pos') then
    raise exception 'ليس لديك صلاحية تسجيل المبيعات';
  end if;

  if not exists (
    select 1
    from public.branches
    where id = _branch
      and tenant_id = _tenant
      and is_active
  ) then
    raise exception 'الفرع غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(_tenant)
     and not exists (
    select 1
    from public.memberships m
    where m.tenant_id = _tenant
      and m.user_id = v_uid
      and m.is_active
      and m.role::text in ('owner', 'manager', 'cashier')
      and (
        m.role::text = 'owner'
        or m.branch_id is null
        or m.branch_id = _branch
      )
  ) then
    raise exception 'غير مسموح لك بالبيع في هذا الفرع';
  end if;

  if _items is null
     or jsonb_typeof(_items) <> 'array'
     or jsonb_array_length(_items) = 0 then
    raise exception 'الطلب فارغ';
  end if;

  if jsonb_array_length(_items) > 100 then
    raise exception 'عدد أصناف الطلب كبير جداً';
  end if;

  if coalesce(_payment_method, '') not in ('cash', 'card', 'wallet', 'other') then
    raise exception 'طريقة دفع غير صحيحة';
  end if;

  if coalesce(_order_type, '') not in ('dine_in', 'takeaway', 'delivery') then
    raise exception 'نوع طلب غير صحيح';
  end if;

  -- A discount is either money off the bill or a percentage of it, never both.
  -- A percentage above 100 would hand the guest back more than the items cost,
  -- so the database refuses it instead of quietly capping it.
  if _discount_percent is not null
     and (_discount_percent < 0 or _discount_percent > 100) then
    raise exception 'نسبة الخصم غير صحيحة: لازم تكون بين 0 و 100';
  end if;

  select id
  into v_session
  from public.cash_sessions
  where branch_id = _branch
    and tenant_id = _tenant
    and status = 'open'
  order by opened_at desc
  limit 1;

  if v_session is null then
    raise exception 'افتح وردية أولاً قبل تسجيل المبيعات';
  end if;

  select *
  into v_t
  from public.tenants
  where id = _tenant;

  if not found then
    raise exception 'بيانات الكافيه غير موجودة';
  end if;

  for it in
    select
      x.quantity,
      v.selling_price,
      p.name as pname
    from jsonb_to_recordset(_items)
      as x(variant_id uuid, quantity numeric)
    left join public.product_variants v
      on v.id = x.variant_id
      and v.tenant_id = _tenant
      and v.is_active
    left join public.products p
      on p.id = v.product_id
      and p.is_active
  loop
    if it.pname is null then
      raise exception 'منتج غير متاح للبيع';
    end if;

    if it.quantity is null
       or it.quantity <= 0
       or it.quantity > 1000 then
      raise exception 'كمية غير صحيحة';
    end if;

    v_sub := v_sub + round(it.quantity * it.selling_price, 2);
  end loop;

  -- A percentage is read on the bill's items before the discount, rounded to the
  -- piastre; a fixed amount keeps exactly the rule it had.
  v_disc := case
    when _discount_percent is not null then least(round(v_sub * _discount_percent / 100, 2), v_sub)
    else least(greatest(coalesce(_discount, 0), 0), v_sub)
  end;

  -- A service charge is taken on what the guest actually pays for the items
  -- (subtotal after discount). VAT is then charged on the items plus the service,
  -- so the tax base and the total always agree with the printed bill.
  v_service := round(
    (v_sub - v_disc) * coalesce(v_t.service_percent, 0) / 100,
    2
  );

  if v_t.prices_include_vat then
    v_total := v_sub - v_disc + v_service;
    v_tax := round(
      v_total - v_total / (1 + v_t.vat_percent / 100),
      2
    );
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
    discount_percent,
    tax,
    service,
    total,
    payment_method,
    notes,
    created_by,
    payment_status,
    paid_at
  )
  values (
    _tenant,
    _branch,
    v_session,
    _order_type,
    'pending',
    v_sub,
    v_disc,
    nullif(round(_discount_percent, 2), 0),
    v_tax,
    v_service,
    v_total,
    _payment_method,
    nullif(left(trim(coalesce(_notes, '')), 500), ''),
    v_uid,
    'unpaid',
    null
  )
  returning id, order_number
  into v_order, v_number;

  insert into public.order_items (
    tenant_id,
    order_id,
    product_id,
    variant_id,
    product_name,
    quantity,
    unit_price,
    unit_cost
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
    r.cost_per_portion
  from jsonb_to_recordset(_items)
    as x(variant_id uuid, quantity numeric)
  join public.product_variants v
    on v.id = x.variant_id
    and v.tenant_id = _tenant
    and v.is_active
  join public.products p
    on p.id = v.product_id
    and p.is_active
  left join public.recipes r
    on r.id = v.recipe_id;

  -- Keep the original FIFO inventory triggers and recipe logic.
  insert into public.inventory_movements (
    tenant_id,
    branch_id,
    ingredient_id,
    movement_type,
    quantity,
    unit_cost,
    reference_id,
    notes,
    created_by
  )
  select
    _tenant,
    _branch,
    c.ingredient_id,
    'sale',
    -round(sum(c.quantity), 3),
    i.cost_per_base_unit,
    v_order,
    'بيع طلب #' || v_number,
    v_uid
  from public.order_items oi
  join public.product_variants v
    on v.id = oi.variant_id
  cross join lateral public.recipe_consumption(
    v.recipe_id,
    oi.quantity
  ) c
  join public.ingredients i
    on i.id = c.ingredient_id
  where oi.order_id = v_order
    and v.recipe_id is not null
  group by c.ingredient_id, i.cost_per_base_unit
  having round(sum(c.quantity), 3) > 0;

  -- Payment is finalized only after all inventory operations succeed.
  update public.orders
  set
    status = 'completed',
    payment_status = 'paid',
    paid_at = now(),
    updated_at = now()
  where id = v_order
    and tenant_id = _tenant
    and status = 'pending'
    and payment_status = 'unpaid';

  if not found then
    raise exception 'تعذر إتمام عملية الدفع';
  end if;

  return v_order;
end;
$function$;


CREATE OR REPLACE FUNCTION public.create_draft_order(_tenant uuid, _branch uuid, _items jsonb, _order_type text DEFAULT 'dine_in'::text, _table_label text DEFAULT NULL::text, _discount numeric DEFAULT 0, _notes text DEFAULT NULL::text, _append boolean DEFAULT false, _append_order uuid DEFAULT NULL::uuid, _discount_percent numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- A discount is either money off the bill or a percentage of it, never both.
  -- A percentage above 100 would hand the guest back more than the items cost,
  -- so the database refuses it instead of quietly capping it.
  if _discount_percent is not null
     and (_discount_percent < 0 or _discount_percent > 100) then
    raise exception 'نسبة الخصم غير صحيحة: لازم تكون بين 0 و 100';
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
  -- can be added to: money collected on a closed shift cannot be reopened. When
  -- the cashier picked a ticket, that one; otherwise the oldest, as before.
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
      and (_append_order is null or o.id = _append_order)
    order by o.created_at, o.id
    limit 1
    for update;

    if _append_order is not null and not found then
      raise exception 'الفاتورة المختارة للطاولة % مش مفتوحة على الوردية الحالية.', btrim(_table_label);
    end if;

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

    -- A round added to a table's bill: a fixed discount adds to the one the bill
    -- already carries, and a percentage is read on the whole bill as it now stands.
    v_disc := case
      when _discount_percent is not null then least(round(v_ticket_sub * _discount_percent / 100, 2), v_ticket_sub)
      else least(greatest(coalesce(v_running.discount, 0) + coalesce(_discount, 0), 0), v_ticket_sub)
    end;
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
        discount_percent = case
          when _discount_percent is not null then nullif(round(_discount_percent, 2), 0)
          else discount_percent
        end,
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

  -- A percentage is read on the bill's items before the discount, rounded to the
  -- piastre; a fixed amount keeps exactly the rule it had.
  v_disc := case
    when _discount_percent is not null then least(round(v_sub * _discount_percent / 100, 2), v_sub)
    else least(greatest(coalesce(_discount, 0), 0), v_sub)
  end;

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
    discount_percent,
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
    nullif(round(_discount_percent, 2), 0),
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


CREATE OR REPLACE FUNCTION public.update_draft_order(_order uuid, _items jsonb, _order_type text DEFAULT NULL::text, _table_label text DEFAULT NULL::text, _discount numeric DEFAULT NULL::numeric, _notes text DEFAULT NULL::text, _discount_percent numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_support boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول أولاً';
  END IF;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = _order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF v_order.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'لا يمكن تعديل طلب موجود في المحذوفات';
  END IF;
  v_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);
  IF NOT v_support AND (
    NOT public.can_write(v_order.tenant_id, 'pos')
    OR NOT EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = v_order.tenant_id AND m.user_id = v_uid
        AND m.is_active AND m.role::text IN ('owner', 'manager', 'cashier')
        AND (m.role::text = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_order.branch_id)
    )
  ) THEN RAISE EXCEPTION 'ليس لديك صلاحية تعديل هذا الطلب'; END IF;
  IF v_order.status <> 'pending'
     OR v_order.payment_status IS DISTINCT FROM 'unpaid'
     OR v_order.barista_status NOT IN ('not_sent', 'rejected', 'sent') THEN
    RAISE EXCEPTION 'لا يمكن تعديل الطلب بعد قبول الباريستا أو الدفع';
  END IF;
  IF v_order.cash_session_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cash_sessions cs
    WHERE cs.id = v_order.cash_session_id AND cs.tenant_id = v_order.tenant_id
      AND cs.branch_id = v_order.branch_id AND cs.status = 'open'
  ) THEN RAISE EXCEPTION 'وردية الطلب مغلقة؛ لا يمكن تعديله'; END IF;
  PERFORM public.update_draft_order_internal(
    _order, _items, _order_type, _table_label, _discount, _notes, _discount_percent
  );
END;
$function$;


CREATE OR REPLACE FUNCTION public.update_draft_order_internal(_order uuid, _items jsonb, _order_type text DEFAULT NULL::text, _table_label text DEFAULT NULL::text, _discount numeric DEFAULT NULL::numeric, _notes text DEFAULT NULL::text, _discount_percent numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_t public.tenants%rowtype;
  v_sub numeric := 0;
  v_disc numeric := 0;
  v_tax numeric := 0;
  v_service numeric := 0;
  v_total numeric := 0;
  v_type text;
  v_effective_table text;
  v_item record;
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
    raise exception 'ليس لديك صلاحية تعديل الطلب';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not exists (
    select 1
    from public.memberships m
    where m.tenant_id = v_order.tenant_id
      and m.user_id = v_uid
      and m.is_active
      and m.role::text in ('owner', 'manager', 'cashier')
      and (
        m.role::text = 'owner'
        or m.branch_id is null
        or m.branch_id = v_order.branch_id
      )
  ) then
    raise exception 'ليس لديك صلاحية تعديل هذا الطلب';
  end if;

  if v_order.status <> 'pending'
     or v_order.payment_status is distinct from 'unpaid'
     or v_order.barista_status not in ('not_sent', 'rejected', 'sent') then
    raise exception 'لا يمكن تعديل الطلب بعد قبول الباريستا أو الدفع';
  end if;

  if _items is null
     or jsonb_typeof(_items) <> 'array'
     or jsonb_array_length(_items) = 0 then
    raise exception 'لا يمكن حفظ طلب فارغ';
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

  v_type := coalesce(_order_type, v_order.order_type);

  if v_type not in ('dine_in', 'takeaway', 'delivery') then
    raise exception 'نوع الطلب غير صحيح';
  end if;

  v_effective_table := coalesce(
    nullif(trim(_table_label), ''),
    v_order.table_label
  );

  if v_type = 'dine_in'
     and nullif(trim(coalesce(v_effective_table, '')), '') is null then
    raise exception 'يجب تحديد رقم الطاولة';
  end if;

  if _table_label is not null and char_length(trim(_table_label)) > 80 then
    raise exception 'اسم الطاولة أو الطلب طويل جداً';
  end if;

  if _notes is not null and char_length(_notes) > 500 then
    raise exception 'ملاحظات الطلب تتجاوز 500 حرف';
  end if;

  select t.*
  into v_t
  from public.tenants t
  where t.id = v_order.tenant_id;

  if not found then
    raise exception 'بيانات الكافيه غير موجودة';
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
      and v.tenant_id = v_order.tenant_id
      and v.is_active
    left join public.products p
      on p.id = v.product_id
      and p.tenant_id = v_order.tenant_id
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

  -- A discount is either money off the bill or a percentage of it, never both.
  -- A percentage above 100 would hand the guest back more than the items cost,
  -- so the database refuses it instead of quietly capping it.
  if _discount_percent is not null
     and (_discount_percent < 0 or _discount_percent > 100) then
    raise exception 'نسبة الخصم غير صحيحة: لازم تكون بين 0 و 100';
  end if;

  -- A percentage bill is recomputed on the new items when only the lines changed,
  -- so its discount and its total never drift apart.
  v_disc := case
    when _discount_percent is not null then least(round(v_sub * _discount_percent / 100, 2), v_sub)
    when _discount is not null then least(greatest(coalesce(_discount, 0), 0), v_sub)
    when v_order.discount_percent is not null then least(round(v_sub * v_order.discount_percent / 100, 2), v_sub)
    else least(greatest(coalesce(v_order.discount, 0), 0), v_sub)
  end;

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
      (v_sub - v_disc + v_service) * coalesce(v_t.vat_percent, 0) / 100,
      2
    );
    v_total := v_sub - v_disc + v_service + v_tax;
  end if;

  delete from public.order_items
  where order_id = _order
    and tenant_id = v_order.tenant_id;

  insert into public.order_items (
    tenant_id,
    order_id,
    product_id,
    variant_id,
    product_name,
    quantity,
    unit_price,
    unit_cost,
    notes
  )
  select
    v_order.tenant_id,
    _order,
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
    nullif(left(trim(coalesce(x.notes, '')), 300), '')
  from jsonb_to_recordset(_items)
    as x(variant_id uuid, quantity numeric, notes text)
  join public.product_variants v
    on v.id = x.variant_id
    and v.tenant_id = v_order.tenant_id
    and v.is_active
  join public.products p
    on p.id = v.product_id
    and p.tenant_id = v_order.tenant_id
    and p.is_active
  left join public.recipes r
    on r.id = v.recipe_id
    and r.tenant_id = v_order.tenant_id;

  update public.orders
  set
    order_type = v_type,
    table_label = nullif(left(trim(coalesce(v_effective_table, '')), 80), ''),
    subtotal = v_sub,
    discount = v_disc,
    discount_percent = case
      when _discount_percent is not null then nullif(round(_discount_percent, 2), 0)
      when _discount is not null then null
      else v_order.discount_percent
    end,
    tax = v_tax,
    service = v_service,
    total = v_total,
    notes = nullif(
      left(trim(coalesce(_notes, v_order.notes, '')), 500),
      ''
    ),
    barista_status = 'not_sent',
    barista_rejection_reason = null,
    barista_responded_at = null,
    sent_to_barista_at = null,
    updated_at = now()
  where id = _order
    and tenant_id = v_order.tenant_id;
end;
$function$;


CREATE OR REPLACE FUNCTION public.remove_order_item(_order uuid, _item_id uuid, _reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_t public.tenants%rowtype;
  v_item public.order_items%rowtype;
  v_support boolean;
  v_session uuid;
  v_lines integer := 0;
  v_sub numeric := 0;
  v_disc numeric := 0;
  v_tax numeric := 0;
  v_service numeric := 0;
  v_total numeric := 0;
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

  if v_order.deleted_at is not null then
    raise exception 'الفاتورة دي في المحذوفات؛ استعادها الأول';
  end if;

  v_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);

  if not v_support and (
    not public.can_write(v_order.tenant_id, 'pos')
    or not exists (
      select 1
      from public.memberships m
      where m.tenant_id = v_order.tenant_id
        and m.user_id = v_uid
        and m.is_active
        and m.role::text in ('owner', 'manager', 'cashier')
        and (
          m.role::text = 'owner'
          or m.branch_id is null
          or m.branch_id = v_order.branch_id
        )
    )
  ) then
    raise exception 'ليس لديك صلاحية تعديل هذه الفاتورة';
  end if;

  if v_order.status not in ('draft', 'pending')
     or v_order.payment_status is distinct from 'unpaid' then
    raise exception 'مسح صنف متاح للفاتورة المفتوحة اللي لسه ما اتحصّلتش. الفاتورة المدفوعة ليها مرتجع';
  end if;

  -- A bill carried to "the next shift" has no shift of its own: carry_open_table
  -- sets cash_session_id to null. Its items can still be edited, so the bill goes
  -- onto the branch's open shift first - the same thing paying it now does. A bill
  -- whose shift has actually closed keeps the refusal, because that shift's money
  -- has been counted.
  if v_order.cash_session_id is null then
    select cs.id
    into v_session
    from public.cash_sessions cs
    where cs.tenant_id = v_order.tenant_id
      and cs.branch_id = v_order.branch_id
      and cs.status = 'open'
    order by cs.opened_at desc
    limit 1;

    if v_session is null then
      raise exception 'مفيش وردية مفتوحة على الفرع ده — افتح وردية الأول وبعدها عدّل الفاتورة';
    end if;

    update public.orders
    set cash_session_id = v_session,
        updated_at = now()
    where id = v_order.id
      and tenant_id = v_order.tenant_id;

    v_order.cash_session_id := v_session;
  elsif not exists (
    select 1
    from public.cash_sessions cs
    where cs.id = v_order.cash_session_id
      and cs.tenant_id = v_order.tenant_id
      and cs.branch_id = v_order.branch_id
      and cs.status = 'open'
  ) then
    raise exception 'وردية الفاتورة مقفولة؛ مينفعش تعدل أصنافها';
  end if;

  select oi.* into v_item
  from public.order_items oi
  where oi.id = _item_id
    and oi.order_id = v_order.id
    and oi.tenant_id = v_order.tenant_id
  for update;

  if not found then
    raise exception 'الصنف ده مش موجود في الفاتورة';
  end if;

  if coalesce(v_item.refunded_quantity, 0) > 0 then
    raise exception 'الصنف ده عليه مرتجع؛ مينفعش يتحذف';
  end if;

  select count(*) into v_lines
  from public.order_items oi
  where oi.order_id = v_order.id
    and oi.tenant_id = v_order.tenant_id;

  if v_lines <= 1 then
    raise exception 'مينفعش تمسح آخر صنف في الفاتورة. لو الطلب خلص، احذف الفاتورة نفسها.';
  end if;

  -- Money already took stock out of the store; that line has to come back through
  -- the refund, never through this delete.
  if exists (
    select 1
    from public.inventory_movements m
    where m.reference_id = v_order.id
      and m.movement_type = 'sale'
  ) then
    raise exception 'الفاتورة دي اتحصّلت والمخزون اتصرف منها؛ استخدم المرتجع بدل مسح الصنف';
  end if;

  select t.* into v_t
  from public.tenants t
  where t.id = v_order.tenant_id;

  if not found then
    raise exception 'بيانات الكافيه غير موجودة';
  end if;

  -- The order log reads the reason from here, so the line's removal says why.
  perform set_config('cafeos.item_removal_reason', coalesce(btrim(_reason), ''), true);

  delete from public.order_items
  where id = v_item.id
    and order_id = v_order.id
    and tenant_id = v_order.tenant_id;

  -- The bill is rebuilt with the same formula update_draft_order_internal uses:
  -- discount never exceeds the items, the service charge is taken on what the
  -- guest pays for the items, and VAT is then taken on items plus service.
  select coalesce(sum(round(oi.quantity * oi.unit_price, 2)), 0)
    into v_sub
  from public.order_items oi
  where oi.order_id = v_order.id
    and oi.tenant_id = v_order.tenant_id;

  -- A percentage bill is read on the items it still holds, so removing a line
  -- takes its share of the discount with it.
  v_disc := case
    when v_order.discount_percent is not null then least(round(v_sub * v_order.discount_percent / 100, 2), v_sub)
    else least(greatest(coalesce(v_order.discount, 0), 0), v_sub)
  end;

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
      (v_sub - v_disc + v_service) * coalesce(v_t.vat_percent, 0) / 100,
      2
    );
    v_total := v_sub - v_disc + v_service + v_tax;
  end if;

  update public.orders
  set subtotal = v_sub,
      discount = v_disc,
      service = v_service,
      tax = v_tax,
      total = v_total,
      updated_at = now()
  where id = v_order.id
    and tenant_id = v_order.tenant_id;
end;
$function$;


CREATE OR REPLACE FUNCTION public.shift_summary(_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.cash_sessions%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select * into v_session
  from public.cash_sessions s
  where s.id = _session;

  if not found then
    raise exception 'الوردية غير موجودة';
  end if;

  if not public.platform_admin_has_operational_support_session(v_session.tenant_id)
     and not public.has_module(v_session.tenant_id, 'pos')
     and not public.has_module(v_session.tenant_id, 'reports') then
    raise exception 'ليس لديك صلاحية قراءة هذه الوردية';
  end if;

  with scope as (
    select o.*
    from public.orders o
    where o.cash_session_id = v_session.id
      and o.tenant_id = v_session.tenant_id
      and o.deleted_at is null
  ),
  -- Every bill collected in this shift, including one that was later refunded:
  -- the report shows the money that came in and the money that went back on
  -- separate lines, so the cash row and the refund row always add up to the
  -- expected drawer instead of one hiding inside the other.
  paid as (
    select *
    from scope
    where (payment_status in ('paid', 'refunded') or (status = 'completed' and payment_status is null))
      and status not in ('cancelled', 'voided')
  ),
  methods as (
    select p.method, count(distinct p.order_id) as orders_count, coalesce(sum(p.amount), 0) as total
    from public.order_payments p
    join paid o on o.id = p.order_id
    where p.tenant_id = v_session.tenant_id
      and p.cash_session_id = v_session.id
    group by p.method
  ),
  drawer as (
    select
      coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_in,
      coalesce(sum(p.amount) filter (where p.method <> 'cash'), 0) as outside
    from public.order_payments p
    join paid o on o.id = p.order_id
    where p.tenant_id = v_session.tenant_id
      and p.cash_session_id = v_session.id
  ),
  refunds as (
    select count(*) as refund_count,
           coalesce(sum(r.amount), 0) as refund_total,
           coalesce(sum(r.amount) filter (where coalesce(r.method, 'cash') = 'cash'), 0)
             + coalesce((
                 select sum(cm.amount)
                 from public.cash_movements cm
                 where cm.cash_session_id = v_session.id
                   and cm.tenant_id = v_session.tenant_id
                   and cm.movement_type = 'withdrawal'
                   and cm.source = 'refund'
               ), 0) as cash_back
    from public.order_refunds r
    where r.cash_session_id = v_session.id
      and r.tenant_id = v_session.tenant_id
  ),
  movements as (
    select
      coalesce(sum(cm.amount) filter (where cm.movement_type = 'withdrawal' and cm.source = 'manual'), 0) as withdrawals,
      coalesce(sum(cm.amount) filter (where cm.movement_type = 'deposit'), 0) as deposits
    from public.cash_movements cm
    where cm.cash_session_id = v_session.id
      and cm.tenant_id = v_session.tenant_id
  ),
  spent as (
    select coalesce(sum(e.amount), 0) as cash_expenses
    from public.expenses e
    where e.cash_session_id = v_session.id
      and e.tenant_id = v_session.tenant_id
  ),
  splits as (
    select count(*) as bill_count, coalesce(sum(total), 0) as total
    from paid
    where payment_method = 'split'
  ),
  late as (
    select count(*) as order_count, coalesce(sum(total), 0) as total
    from paid
    where offline_captured_at is not null
      and offline_captured_at < v_session.opened_at
  ),
  unpaid as (
    select count(*) as order_count, coalesce(sum(total), 0) as total
    from scope
    where payment_status is distinct from 'paid'
      and payment_status is distinct from 'refunded'
      and status not in ('cancelled', 'voided')
      and coalesce(online_order_status, '') <> 'cancelled'
  ),
  -- One row per order's item count, so the staff totals never fan out.
  order_item_totals as (
    select oi.order_id, coalesce(sum(oi.quantity), 0) as items_count
    from public.order_items oi
    join paid o on o.id = oi.order_id
    where oi.tenant_id = v_session.tenant_id
    group by oi.order_id
  ),
  item_lines as (
    select
      coalesce(nullif(btrim(c.name), ''), 'بدون تصنيف') as category,
      oi.product_name as name,
      oi.unit_price as unit_price,
      coalesce(sum(oi.quantity), 0) as quantity,
      coalesce(sum(oi.line_total), 0) as total
    from public.order_items oi
    join paid o on o.id = oi.order_id
    left join public.products pr
      on pr.id = oi.product_id
     and pr.tenant_id = oi.tenant_id
    left join public.categories c
      on c.id = pr.category_id
     and c.tenant_id = pr.tenant_id
    where oi.tenant_id = v_session.tenant_id
    group by 1, 2, 3
  ),
  staff_lines as (
    select
      o.created_by as user_id,
      count(*) as orders_count,
      coalesce(sum(oi.items_count), 0) as items_count,
      coalesce(sum(o.total), 0) as sales
    from paid o
    left join order_item_totals oi on oi.order_id = o.id
    group by o.created_by
  )
  select jsonb_build_object(
    'session', jsonb_build_object(
      'id', v_session.id,
      'branch_id', v_session.branch_id,
      'status', v_session.status,
      'opened_at', v_session.opened_at,
      'closed_at', v_session.closed_at,
      'opening_balance', v_session.opening_balance,
      'expected_balance', v_session.expected_balance,
      'closing_balance', v_session.closing_balance
    ),
    'orders_count', (select count(*) from paid),
    'sales', (select coalesce(sum(total), 0) from paid),
    'discount', (select coalesce(sum(discount), 0) from paid),
    -- The same discounts, split by how the cashier took them: a fixed amount off
    -- the bill, or a percentage of it. The close sheet names the percentage part
    -- so a 10% bill never reads as a 10-pound one.
    'discount_amount_part', (
      select coalesce(sum(discount), 0) from paid where discount_percent is null
    ),
    'discount_percent_part', (
      select coalesce(sum(discount), 0) from paid where discount_percent is not null
    ),
    'discount_percent_bills', (
      select count(*) from paid where discount_percent is not null
    ),
    'tax', (select coalesce(sum(tax), 0) from paid),
    'service', (select coalesce(sum(service), 0) from paid),
    'methods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'method', m.method,
        'orders_count', m.orders_count,
        'total', m.total
      ) order by m.total desc)
      from methods m
    ), '[]'::jsonb),
    'drawer', jsonb_build_object(
      'cash_in', (select cash_in from drawer),
      'outside', (select outside from drawer),
      'withdrawals', (select withdrawals from movements),
      'deposits', (select deposits from movements),
      'cash_refunded', (select cash_back from refunds),
      'expenses', (select cash_expenses from spent)
    ),
    'refunds', jsonb_build_object(
      'count', (select refund_count from refunds),
      'total', (select refund_total from refunds)
    ),
    'split_bills', jsonb_build_object(
      'count', (select bill_count from splits),
      'total', (select total from splits)
    ),
    'late_orders', jsonb_build_object(
      'count', (select order_count from late),
      'total', (select total from late)
    ),
    'unpaid', jsonb_build_object(
      'count', (select order_count from unpaid),
      'total', (select total from unpaid)
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'category', i.category,
        'name', i.name,
        'quantity', i.quantity,
        'unit_price', i.unit_price,
        'total', i.total
      ) order by i.quantity desc, i.total desc, i.name)
      from item_lines i
    ), '[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id,
        'name', case
          when s.user_id is null then 'غير مسجّل'
          else coalesce(
            nullif(btrim(pr.full_name), ''),
            nullif(btrim(pr.phone), ''),
            (
              select case m.role
                       when 'owner' then 'المالك'
                       when 'manager' then 'المدير'
                       when 'cashier' then 'الكاشير'
                       when 'captain' then 'الكابتن'
                       when 'barista' then 'الباريستا'
                       when 'shisha' then 'صنايعي الشيشة'
                       when 'inventory_manager' then 'مسؤول المخزون'
                       else coalesce(m.role::text, 'مستخدم غير معروف')
                     end
              from public.memberships m
              where m.user_id = s.user_id
                and m.tenant_id = v_session.tenant_id
              order by m.created_at
              limit 1
            ),
            'مستخدم غير معروف'
          )
        end,
        'orders_count', s.orders_count,
        'items_count', s.items_count,
        'sales', s.sales
      ) order by s.items_count desc, s.sales desc, s.orders_count desc)
      from staff_lines s
      left join public.profiles pr on pr.id = s.user_id
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$function$;


CREATE OR REPLACE FUNCTION public.shift_close_payload(_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.cash_sessions%rowtype;
  v_result jsonb;
begin
  select * into v_session
  from public.cash_sessions s
  where s.id = _session;

  if not found then
    return null;
  end if;

  with scope as (
    select o.*
    from public.orders o
    where o.cash_session_id = v_session.id
      and o.tenant_id = v_session.tenant_id
      and o.deleted_at is null
  ),
  paid as (
    select *
    from scope
    where (payment_status in ('paid', 'refunded') or (status = 'completed' and payment_status is null))
      and status not in ('cancelled', 'voided')
  ),
  methods as (
    select p.method, count(distinct p.order_id) as orders_count, coalesce(sum(p.amount), 0) as total
    from public.order_payments p
    join paid o on o.id = p.order_id
    where p.tenant_id = v_session.tenant_id
      and p.cash_session_id = v_session.id
    group by p.method
  ),
  drawer as (
    select
      coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_in,
      coalesce(sum(p.amount) filter (where p.method <> 'cash'), 0) as outside
    from public.order_payments p
    join paid o on o.id = p.order_id
    where p.tenant_id = v_session.tenant_id
      and p.cash_session_id = v_session.id
  ),
  refunds as (
    select count(*) as refund_count,
           coalesce(sum(r.amount), 0) as refund_total,
           coalesce(sum(r.amount) filter (where coalesce(r.method, 'cash') = 'cash'), 0) as cash_back
    from public.order_refunds r
    where r.cash_session_id = v_session.id
      and r.tenant_id = v_session.tenant_id
  ),
  movements as (
    select
      coalesce(sum(cm.amount) filter (where cm.movement_type = 'withdrawal'), 0) as withdrawals,
      coalesce(sum(cm.amount) filter (where cm.movement_type = 'deposit'), 0) as deposits
    from public.cash_movements cm
    where cm.cash_session_id = v_session.id
      and cm.tenant_id = v_session.tenant_id
  ),
  spent as (
    select coalesce(sum(e.amount), 0) as cash_expenses
    from public.expenses e
    where e.cash_session_id = v_session.id
      and e.tenant_id = v_session.tenant_id
  ),
  splits as (
    select count(*) as bill_count, coalesce(sum(total), 0) as total
    from paid
    where payment_method = 'split'
  ),
  late as (
    select count(*) as order_count, coalesce(sum(total), 0) as total
    from paid
    where offline_captured_at is not null
      and offline_captured_at < v_session.opened_at
  ),
  unpaid as (
    select count(*) as order_count, coalesce(sum(total), 0) as total
    from scope
    where payment_status is distinct from 'paid'
      and payment_status is distinct from 'refunded'
      and status not in ('cancelled', 'voided')
      and coalesce(online_order_status, '') <> 'cancelled'
  ),
  order_item_totals as (
    select oi.order_id, coalesce(sum(oi.quantity), 0) as items_count
    from public.order_items oi
    join paid o on o.id = oi.order_id
    where oi.tenant_id = v_session.tenant_id
    group by oi.order_id
  ),
  item_lines as (
    select
      coalesce(nullif(btrim(c.name), ''), 'بدون تصنيف') as category,
      oi.product_name as name,
      oi.unit_price as unit_price,
      coalesce(sum(oi.quantity), 0) as quantity,
      coalesce(sum(oi.line_total), 0) as total
    from public.order_items oi
    join paid o on o.id = oi.order_id
    left join public.products pr
      on pr.id = oi.product_id
     and pr.tenant_id = oi.tenant_id
    left join public.categories c
      on c.id = pr.category_id
     and c.tenant_id = pr.tenant_id
    where oi.tenant_id = v_session.tenant_id
    group by 1, 2, 3
  ),
  -- What left the drawer, line by line, so the message can name it instead of
  -- showing one withdrawal figure. Same rows the drawer totals are built from.
  drawer_lines as (
    select coalesce(jsonb_agg(line order by line->>'at'), '[]'::jsonb) as lines
    from (
      select jsonb_build_object(
        'kind', 'withdrawal',
        'amount', cm.amount,
        'label', nullif(btrim(cm.reason), ''),
        'at', cm.created_at,
        'who', (select coalesce(nullif(btrim(pr.full_name), ''), nullif(btrim(pr.phone), ''))
                from public.profiles pr where pr.id = cm.created_by)
      ) as line
      from public.cash_movements cm
      where cm.cash_session_id = v_session.id
        and cm.tenant_id = v_session.tenant_id
        and cm.movement_type = 'withdrawal'
      union all
      select jsonb_build_object(
        'kind', 'expense',
        'amount', e.amount,
        'label', coalesce(nullif(btrim(e.description), ''), nullif(btrim(e.category), ''), 'مصروف'),
        'at', coalesce(e.spent_at, e.created_at),
        'who', (select coalesce(nullif(btrim(pr.full_name), ''), nullif(btrim(pr.phone), ''))
                from public.profiles pr where pr.id = e.created_by)
      ) as line
      from public.expenses e
      where e.cash_session_id = v_session.id
        and e.tenant_id = v_session.tenant_id
    ) l
  ),
  staff_lines as (
    select
      o.created_by as user_id,
      count(*) as orders_count,
      coalesce(sum(oi.items_count), 0) as items_count,
      coalesce(sum(o.total), 0) as sales
    from paid o
    left join order_item_totals oi on oi.order_id = o.id
    group by o.created_by
  )
  select jsonb_build_object(
    'session', jsonb_build_object(
      'id', v_session.id,
      'branch_id', v_session.branch_id,
      'status', v_session.status,
      'opened_at', v_session.opened_at,
      'closed_at', v_session.closed_at,
      'opening_balance', v_session.opening_balance,
      'expected_balance', v_session.expected_balance,
      'closing_balance', v_session.closing_balance
    ),
    'orders_count', (select count(*) from paid),
    'sales', (select coalesce(sum(total), 0) from paid),
    'discount', (select coalesce(sum(discount), 0) from paid),
    -- The same discounts, split by how the cashier took them: a fixed amount off
    -- the bill, or a percentage of it. The close sheet names the percentage part
    -- so a 10% bill never reads as a 10-pound one.
    'discount_amount_part', (
      select coalesce(sum(discount), 0) from paid where discount_percent is null
    ),
    'discount_percent_part', (
      select coalesce(sum(discount), 0) from paid where discount_percent is not null
    ),
    'discount_percent_bills', (
      select count(*) from paid where discount_percent is not null
    ),
    'tax', (select coalesce(sum(tax), 0) from paid),
    'service', (select coalesce(sum(service), 0) from paid),
    'methods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'method', m.method,
        'orders_count', m.orders_count,
        'total', m.total
      ) order by m.total desc)
      from methods m
    ), '[]'::jsonb),
    'drawer', jsonb_build_object(
      'cash_in', (select cash_in from drawer),
      'outside', (select outside from drawer),
      'withdrawals', (select withdrawals from movements),
      'deposits', (select deposits from movements),
      'cash_refunded', (select cash_back from refunds),
      'expenses', (select cash_expenses from spent),
      'lines', (select lines from drawer_lines)
    ),
    'refunds', jsonb_build_object(
      'count', (select refund_count from refunds),
      'total', (select refund_total from refunds)
    ),
    'split_bills', jsonb_build_object(
      'count', (select bill_count from splits),
      'total', (select total from splits)
    ),
    'late_orders', jsonb_build_object(
      'count', (select order_count from late),
      'total', (select total from late)
    ),
    'unpaid', jsonb_build_object(
      'count', (select order_count from unpaid),
      'total', (select total from unpaid)
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'category', i.category,
        'name', i.name,
        'quantity', i.quantity,
        'unit_price', i.unit_price,
        'total', i.total
      ) order by i.quantity desc, i.total desc, i.name)
      from item_lines i
    ), '[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id,
        'name', case
          when s.user_id is null then 'غير مسجّل'
          else coalesce(
            nullif(btrim(pr.full_name), ''),
            nullif(btrim(pr.phone), ''),
            (
              select case m.role
                       when 'owner' then 'المالك'
                       when 'manager' then 'المدير'
                       when 'cashier' then 'الكاشير'
                       when 'captain' then 'الكابتن'
                       when 'barista' then 'الباريستا'
                       when 'shisha' then 'صنايعي الشيشة'
                       when 'inventory_manager' then 'مسؤول المخزون'
                       else coalesce(m.role::text, 'مستخدم غير معروف')
                     end
              from public.memberships m
              where m.user_id = s.user_id
                and m.tenant_id = v_session.tenant_id
              order by m.created_at
              limit 1
            ),
            'مستخدم غير معروف'
          )
        end,
        'orders_count', s.orders_count,
        'items_count', s.items_count,
        'sales', s.sales
      ) order by s.items_count desc, s.sales desc, s.orders_count desc)
      from staff_lines s
      left join public.profiles pr on pr.id = s.user_id
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$function$;


-- The same grants the four functions carried before the signatures changed.
revoke all on function public.create_sale(uuid, uuid, jsonb, text, text, numeric, text, numeric) from public, anon, authenticated;
grant execute on function public.create_sale(uuid, uuid, jsonb, text, text, numeric, text, numeric) to service_role;

revoke all on function public.create_draft_order(uuid, uuid, jsonb, text, text, numeric, text, boolean, uuid, numeric) from anon;
grant execute on function public.create_draft_order(uuid, uuid, jsonb, text, text, numeric, text, boolean, uuid, numeric) to authenticated, service_role;

revoke all on function public.update_draft_order(uuid, jsonb, text, text, numeric, text, numeric) from public, anon;
grant execute on function public.update_draft_order(uuid, jsonb, text, text, numeric, text, numeric) to authenticated, service_role;

revoke all on function public.update_draft_order_internal(uuid, jsonb, text, text, numeric, text, numeric) from public, anon, authenticated;
grant execute on function public.update_draft_order_internal(uuid, jsonb, text, text, numeric, text, numeric) to service_role;

commit;
