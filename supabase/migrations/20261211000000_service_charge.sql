-- Little Cafe Command
-- Service charge: a percentage the cafe sets in its settings, added to every bill.
--
--   service = (subtotal - discount) * service_percent / 100
--   VAT base = (subtotal - discount) + service
--   total    = (subtotal - discount) + service + VAT   (VAT added on top)
--   with "prices include VAT", the listed prices plus the service are the gross,
--   and the VAT is read back out of that gross instead of being added to it.
--
-- Every path that writes an order total computes it the same way: the paid sale,
-- the draft order a captain opens, the edit of that draft, and a QR menu order.
-- Applied to the production database before the client change shipped.

begin;

alter table public.tenants
  add column if not exists service_percent numeric(5,2) not null default 0;

alter table public.orders
  add column if not exists service numeric(14,2) not null default 0;

comment on column public.tenants.service_percent is
  'Service charge percentage added to every bill, on top of the discounted items.';
comment on column public.orders.service is
  'The service charge this bill carries, in the cafe currency.';

-- The paid sale at the till.

CREATE OR REPLACE FUNCTION public.create_sale(_tenant uuid, _branch uuid, _items jsonb, _payment_method text DEFAULT 'cash'::text, _order_type text DEFAULT 'dine_in'::text, _discount numeric DEFAULT 0, _notes text DEFAULT NULL::text)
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

  v_disc := least(greatest(coalesce(_discount, 0), 0), v_sub);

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

-- A draft order (an open table).

CREATE OR REPLACE FUNCTION public.create_draft_order(_tenant uuid, _branch uuid, _items jsonb, _order_type text DEFAULT 'dine_in'::text, _table_label text DEFAULT NULL::text, _discount numeric DEFAULT 0, _notes text DEFAULT NULL::text)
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
  v_sub numeric := 0;
  v_disc numeric := 0;
  v_tax numeric := 0;
  v_service numeric := 0;
  v_total numeric := 0;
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

  -- Serialize additions to the same table while allowing multiple unpaid tickets.
  if _order_type = 'dine_in' then
    perform pg_advisory_xact_lock(
      hashtextextended(
        _tenant::text || ':' || _branch::text || ':' || lower(trim(_table_label)),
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
    raise exception 'افتح الوردية أولاً قبل تسجيل الطلب';
  end if;

  select t.*
  into v_t
  from public.tenants t
  where t.id = _tenant;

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
      (v_sub - v_disc + v_service) * coalesce(v_t.vat_percent, 0) / 100,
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
    notes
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
    nullif(left(trim(coalesce(x.notes, '')), 300), '')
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

-- Editing a draft order.

CREATE OR REPLACE FUNCTION public.update_draft_order_internal(_order uuid, _items jsonb, _order_type text DEFAULT NULL::text, _table_label text DEFAULT NULL::text, _discount numeric DEFAULT NULL::numeric, _notes text DEFAULT NULL::text)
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

  v_disc := least(
    greatest(coalesce(_discount, v_order.discount), 0),
    v_sub
  );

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

-- An order placed from the QR menu.

CREATE OR REPLACE FUNCTION public.submit_public_menu_order(_token uuid, _items jsonb, _notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_token_id uuid;
  v_tenant uuid;
  v_branch uuid;
  v_table_label text;
  v_tenant_name text;
  v_currency text;
  v_vat_percent numeric;
  v_service_percent numeric;
  v_prices_include_vat boolean;
  v_session uuid;
  v_order uuid;
  v_order_number bigint;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_tax numeric := 0;
  v_service numeric := 0;
  v_total numeric := 0;
  v_line_total numeric;
  v_product_id uuid;
  v_variant_id uuid;
  v_product_name text;
  v_variant_name text;
  v_price numeric;
  v_unit_cost numeric;
  v_quantity numeric;
  v_item_notes text;
  v_items jsonb := '[]'::jsonb;
  v_item record;
begin
  if _items is null or jsonb_typeof(_items) <> 'array'
     or jsonb_array_length(_items) = 0
     or jsonb_array_length(_items) > 50 then
    raise exception 'السلة فارغة أو تحتوي على عدد أصناف غير مسموح به';
  end if;

  select
    mt.id,
    mt.tenant_id,
    mt.branch_id,
    mt.table_label,
    t.name,
    t.currency,
    t.vat_percent,
    t.service_percent,
    t.prices_include_vat
  into
    v_token_id,
    v_tenant,
    v_branch,
    v_table_label,
    v_tenant_name,
    v_currency,
    v_vat_percent,
    v_service_percent,
    v_prices_include_vat
  from public.public_menu_tokens mt
  join public.tenants t on t.id = mt.tenant_id
  join public.branches b on b.id = mt.branch_id and b.tenant_id = mt.tenant_id
  where mt.token = _token
    and mt.is_active
    and b.is_active
  for update of mt;

  if not found then
    raise exception 'رابط الطلب غير متاح';
  end if;

  if not private.public_menu_feature_enabled(v_tenant) or exists (select 1 from public.tenant_menu_settings s where s.tenant_id = v_tenant and not s.ordering_enabled) then
    raise exception 'الطلب الإلكتروني غير متاح حاليًا لهذا الكافيه';
  end if;

  if exists (
    select 1 from public.public_menu_tokens mt
    where mt.id = v_token_id
      and mt.last_order_at > now() - interval '2 seconds'
  ) then
    raise exception 'انتظر لحظات قبل إرسال طلب آخر';
  end if;

  select cs.id
  into v_session
  from public.cash_sessions cs
  where cs.tenant_id = v_tenant
    and cs.branch_id = v_branch
    and cs.status = 'open'
  order by cs.opened_at desc
  limit 1;

  if v_session is null then
    raise exception 'الكاشير غير متاح حاليًا. حاول مرة أخرى بعد فتح الوردية';
  end if;

  for v_item in
    select *
    from jsonb_to_recordset(_items)
      as x(variant_id uuid, quantity numeric, notes text)
  loop
    if v_item.variant_id is null
       or v_item.quantity is null
       or v_item.quantity <= 0
       or v_item.quantity > 50 then
      raise exception 'صنف أو كمية غير صحيحة';
    end if;

    select
      v.id,
      v.product_id,
      v.name,
      v.selling_price,
      coalesce(r.cost_per_portion, 0),
      p.name
    into
      v_variant_id,
      v_product_id,
      v_variant_name,
      v_price,
      v_unit_cost,
      v_product_name
    from public.product_variants v
    join public.products p
      on p.id = v.product_id
     and p.tenant_id = v.tenant_id
    left join public.categories c
      on c.id = p.category_id
     and c.tenant_id = p.tenant_id
    left join public.recipes r
      on r.id = v.recipe_id
    where v.id = v_item.variant_id
      and v.tenant_id = v_tenant
      and v.is_active
      and p.is_active
      and p.menu_enabled
      and p.deleted_at is null
      and (p.category_id is null or (c.is_active and c.menu_enabled and c.deleted_at is null));

    if not found then
      raise exception 'أحد المنتجات لم يعد متاحًا';
    end if;

    v_quantity := v_item.quantity;
    v_item_notes := nullif(left(trim(coalesce(v_item.notes, '')), 250), '');
    v_line_total := round(v_quantity * v_price, 2);
    v_subtotal := v_subtotal + v_line_total;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id,
      'variant_id', v_variant_id,
      'product_name', left(
        v_product_name ||
        case
          when v_variant_name is not null
            and v_variant_name <> ''
            and v_variant_name <> v_product_name
          then ' - ' || v_variant_name
          else ''
        end,
        200
      ),
      'quantity', v_quantity,
      'unit_price', v_price,
      'unit_cost', v_unit_cost,
      'notes', v_item_notes
    ));
  end loop;

  -- The guest pays a service charge on the items, and VAT sits on top of both.
  v_service := round(v_subtotal * coalesce(v_service_percent, 0) / 100, 2);

  if v_prices_include_vat then
    v_total := v_subtotal + v_service;
    v_tax := round(v_total - v_total / (1 + v_vat_percent / 100), 2);
  else
    v_tax := round((v_subtotal + v_service) * v_vat_percent / 100, 2);
    v_total := v_subtotal + v_service + v_tax;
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
    table_label,
    barista_status,
    sent_to_barista_at,
    order_source,
    online_order_status
  )
  values (
    v_tenant,
    v_branch,
    v_session,
    'dine_in',
    'pending',
    v_subtotal,
    v_discount,
    v_tax,
    v_service,
    v_total,
    null,
    nullif(left(trim(coalesce(_notes, '')), 500), ''),
    null,
    'unpaid',
    v_table_label,
    'not_sent',
    null,
    'qr',
    'awaiting_cashier'
  )
  returning id, order_number
  into v_order, v_order_number;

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
    v_tenant,
    v_order,
    x.product_id,
    x.variant_id,
    x.product_name,
    x.quantity,
    x.unit_price,
    x.unit_cost,
    x.notes
  from jsonb_to_recordset(v_items)
    as x(
      product_id uuid,
      variant_id uuid,
      product_name text,
      quantity numeric,
      unit_price numeric,
      unit_cost numeric,
      notes text
    );

  update public.public_menu_tokens
  set last_order_at = now(),
      updated_at = now()
  where id = v_token_id;

  return jsonb_build_object(
    'order_id', v_order,
    'order_number', v_order_number,
    'total', v_total,
    'currency', v_currency,
    'table_label', v_table_label
  );
end;
$function$;

-- Period figures for the reports page.

CREATE OR REPLACE FUNCTION public.period_kpis(_tenant uuid, _branch uuid, _from date, _to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH tz AS (
    SELECT t.timezone AS z
    FROM public.tenants t
    WHERE t.id = _tenant
  ),
  completed_orders AS (
    SELECT o.id, o.tenant_id, o.branch_id, o.total, o.tax, o.service, o.discount
    FROM public.orders o
    JOIN public.v_sale_orders s ON s.id = o.id
    CROSS JOIN tz
    WHERE o.tenant_id = _tenant
      AND (_branch IS NULL OR o.branch_id = _branch)
      AND o.created_at >= (_from::timestamp AT TIME ZONE tz.z)
      AND o.created_at < ((_to + 1)::timestamp AT TIME ZONE tz.z)
  ),
  all_orders AS (
    SELECT o.id, o.total, o.tax, o.discount, o.status
    FROM public.orders o
    CROSS JOIN tz
    WHERE o.tenant_id = _tenant
      AND (_branch IS NULL OR o.branch_id = _branch)
      AND o.created_at >= (_from::timestamp AT TIME ZONE tz.z)
      AND o.created_at < ((_to + 1)::timestamp AT TIME ZONE tz.z)
  ),
  sales_summary AS (
    SELECT
      count(*) AS orders_count,
      coalesce(sum(total), 0) AS sales,
      coalesce(sum(tax), 0) AS tax,
      coalesce(sum(service), 0) AS service,
      coalesce(sum(discount), 0) AS discount,
      (SELECT count(*) FROM all_orders WHERE status IN ('cancelled', 'refunded')) AS cancelled
    FROM completed_orders
  ),
  uncosted_items AS (
    SELECT count(*) AS item_count
    FROM public.order_items oi
    JOIN completed_orders o ON o.id = oi.order_id
    WHERE oi.unit_cost IS NULL
  ),
  fifo_movements AS (
    SELECT
      m.id,
      abs(m.quantity) AS required_quantity,
      coalesce(sum(a.quantity), 0) AS allocated_quantity,
      coalesce(sum(a.quantity * a.unit_cost), 0) AS fifo_cost
    FROM public.inventory_movements m
    LEFT JOIN public.inventory_cost_allocations a ON a.movement_id = m.id
    JOIN completed_orders o ON o.id = m.reference_id
    WHERE m.tenant_id = _tenant
      AND (_branch IS NULL OR m.branch_id = _branch)
      AND m.movement_type = 'sale'
    GROUP BY m.id, m.quantity
  ),
  fifo_summary AS (
    SELECT
      coalesce(sum(fifo_cost), 0) AS fifo_cogs,
      count(*) FILTER (WHERE allocated_quantity <> required_quantity) AS incomplete_movements
    FROM fifo_movements
  ),
  uncovered_orders AS (
    SELECT count(DISTINCT o.id) AS order_count
    FROM completed_orders o
    JOIN public.order_items oi ON oi.order_id = o.id
    JOIN public.product_variants v ON v.id = oi.variant_id
    WHERE v.recipe_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.inventory_movements m
        WHERE m.reference_id = o.id
          AND m.tenant_id = _tenant
          AND m.movement_type = 'sale'
          AND (_branch IS NULL OR m.branch_id = _branch)
      )
  ),
  expense_summary AS (
    SELECT coalesce(sum(x.amount), 0) AS total
    FROM public.expenses x
    WHERE x.tenant_id = _tenant
      AND (_branch IS NULL OR x.branch_id = _branch)
      AND x.spent_at BETWEEN _from AND _to
  ),
  costing_status AS (
    SELECT (
      f.incomplete_movements = 0
      AND u.item_count = 0
      AND x.order_count = 0
    ) AS is_complete
    FROM fifo_summary f
    CROSS JOIN uncosted_items u
    CROSS JOIN uncovered_orders x
  )
  SELECT jsonb_build_object(
    'orders', s.orders_count,
    'sales', s.sales,
    'tax', s.tax,
    'service', s.service,
    'discount', s.discount,
    'net_sales', s.sales - s.tax,
    'cogs', CASE WHEN cs.is_complete THEN round(f.fifo_cogs, 2) ELSE NULL END,
    'gross_profit', CASE WHEN cs.is_complete THEN round(s.sales - s.tax - f.fifo_cogs, 2) ELSE NULL END,
    'expenses', e.total,
    'net_profit', round(s.sales - s.tax - e.total, 2),
    'avg_ticket', CASE WHEN s.orders_count > 0 THEN round(s.sales / s.orders_count, 2) ELSE 0 END,
    'uncosted_items', u.item_count,
    'incomplete_fifo_movements', f.incomplete_movements,
    'uncovered_orders', x.order_count,
    'cost_complete', cs.is_complete,
    'cancelled', s.cancelled
  )
  FROM sales_summary s
  CROSS JOIN fifo_summary f
  CROSS JOIN uncosted_items u
  CROSS JOIN uncovered_orders x
  CROSS JOIN expense_summary e
  CROSS JOIN costing_status cs;
$function$;

-- A shift's own figures for the shift report.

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
           coalesce(sum(r.amount) filter (where r.method = 'cash'), 0) as cash_back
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
      'cash_refunded', (select cash_back from refunds)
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
    )
  )
  into v_result;

  return v_result;
end;
$function$;

commit;
