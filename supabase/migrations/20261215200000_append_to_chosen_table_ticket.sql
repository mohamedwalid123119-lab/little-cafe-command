-- One ticket per table is the rule, but a table can still be carrying more than
-- one open bill from before that rule (two devices, or a shift that was closed
-- with the bill left open). Until now the till could only add to whichever of
-- them was oldest, and the cashier had no way to say which one they meant. This
-- takes the ticket the cashier picked; leaving it out keeps the old behaviour.

begin;

drop function if exists public.create_draft_order(uuid, uuid, jsonb, text, text, numeric, text);
drop function if exists public.create_draft_order(uuid, uuid, jsonb, text, text, numeric, text, boolean);

create or replace function public.create_draft_order(
  _tenant uuid,
  _branch uuid,
  _items jsonb,
  _order_type text default 'dine_in',
  _table_label text default null,
  _discount numeric default 0,
  _notes text default null,
  _append boolean default false,
  _append_order uuid default null
)
returns uuid
language plpgsql
security definer
set search_path to ''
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

grant execute on function public.create_draft_order(uuid, uuid, jsonb, text, text, numeric, text, boolean, uuid) to authenticated;

commit;
