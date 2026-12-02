-- Allow multiple unpaid tickets for one dine-in table and settle them atomically.
-- Additive migration: existing orders and order history are preserved.
begin;

-- The previous unique index prevented additional tickets for an occupied table.
drop index if exists public.uq_orders_one_unpaid_order_per_table;
create index if not exists idx_orders_open_table_lookup
  on public.orders (tenant_id, branch_id, lower(btrim(table_label)), created_at)
  where order_type = 'dine_in'
    and table_label is not null
    and status in ('draft', 'pending')
    and payment_status = 'unpaid'
    and deleted_at is null;

-- Enforce per-table serialization for every writer, not only the application RPC.
create or replace function public.lock_open_table_ticket_key()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.order_type = 'dine_in'
     and new.status in ('draft', 'pending')
     and new.payment_status = 'unpaid'
     and new.deleted_at is null
     and nullif(pg_catalog.btrim(coalesce(new.table_label, '')), '') is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        new.tenant_id::text || ':' || new.branch_id::text || ':' ||
        pg_catalog.lower(pg_catalog.btrim(new.table_label)),
        0
      )
    );
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_lock_open_table_ticket_key on public.orders;
create trigger trg_lock_open_table_ticket_key
before insert or update of tenant_id, branch_id, order_type, table_label, status, payment_status, deleted_at
on public.orders
for each row execute function public.lock_open_table_ticket_key();

revoke all on function public.lock_open_table_ticket_key() from public, anon, authenticated, service_role;

create or replace function public.create_draft_order(
  _tenant uuid,
  _branch uuid,
  _items jsonb,
  _order_type text default 'dine_in',
  _table_label text default null,
  _discount numeric default 0,
  _notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_session uuid;
  v_t public.tenants%rowtype;
  v_order uuid;
  v_sub numeric := 0;
  v_disc numeric := 0;
  v_tax numeric := 0;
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
      and m.role::text in ('owner', 'manager', 'cashier')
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

  if coalesce(v_t.prices_include_vat, false) then
    v_total := v_sub - v_disc;
    if coalesce(v_t.vat_percent, 0) > 0 then
      v_tax := round(
        v_total - v_total / (1 + v_t.vat_percent / 100),
        2
      );
    end if;
  else
    v_tax := round(
      (v_sub - v_disc) * coalesce(v_t.vat_percent, 0) / 100,
      2
    );
    v_total := v_sub - v_disc + v_tax;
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


-- =========================================================
-- 2. UPDATE AN UNPAID ORDER
-- NULL table/notes parameters preserve existing values.
-- =========================================================

-- Pay every unpaid ticket for one table in a single database transaction.
-- If any ticket fails validation or FIFO stock consumption, all payments roll back.
create or replace function public.pay_table_orders(
  _tenant uuid,
  _branch uuid,
  _table_label text,
  _order_ids uuid[],
  _payment_method text
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_count integer := 0;
  v_expected integer;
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
       select 1 from public.memberships m
       where m.tenant_id = _tenant
         and m.user_id = v_uid
         and m.is_active
         and m.role::text in ('owner', 'manager', 'cashier')
         and (m.role::text = 'owner' or m.branch_id is null or m.branch_id = _branch)
     ) then
    raise exception 'ليس لديك صلاحية تحصيل هذه الطاولة';
  end if;

  if nullif(trim(coalesce(_table_label, '')), '') is null
     or coalesce(array_length(_order_ids, 1), 0) = 0
     or coalesce(array_length(_order_ids, 1), 0) > 50 then
    raise exception 'بيانات تحصيل الطاولة غير صحيحة';
  end if;

  if (select count(distinct ids.order_id) from unnest(_order_ids) as ids(order_id)) <> array_length(_order_ids, 1) then
    raise exception 'قائمة الطلبات تحتوي على تكرار';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(_tenant::text || ':' || _branch::text || ':' || lower(trim(_table_label)), 0)
  );

  select count(*) into v_expected
  from public.orders o
  where o.id = any(_order_ids)
    and o.tenant_id = _tenant
    and o.branch_id = _branch
    and o.order_type = 'dine_in'
    and lower(trim(o.table_label)) = lower(trim(_table_label))
    and o.status = 'pending'
    and o.payment_status = 'unpaid'
    and o.deleted_at is null;

  if v_expected <> array_length(_order_ids, 1)
     or v_expected <> (
       select count(*)
       from public.orders o
       where o.tenant_id = _tenant
         and o.branch_id = _branch
         and o.order_type = 'dine_in'
         and lower(trim(o.table_label)) = lower(trim(_table_label))
         and o.status = 'pending'
         and o.payment_status = 'unpaid'
         and o.deleted_at is null
     ) then
    raise exception 'تغيرت حالة أحد طلبات الطاولة. حدّث القائمة وحاول مرة أخرى';
  end if;

  -- Lock all target orders in deterministic order before payment.
  perform 1
  from public.orders o
  where o.id = any(_order_ids)
    and o.tenant_id = _tenant
  order by o.id
  for update;

  for v_order in
    select o.*
    from public.orders o
    where o.id = any(_order_ids)
      and o.tenant_id = _tenant
      and o.branch_id = _branch
      and o.order_type = 'dine_in'
      and lower(trim(o.table_label)) = lower(trim(_table_label))
      and o.status = 'pending'
      and o.payment_status = 'unpaid'
      and o.deleted_at is null
    order by o.created_at, o.id
  loop
    if v_order.barista_status is distinct from 'accepted' then
      raise exception 'لا يمكن تحصيل الطاولة قبل قبول الباريستا لكل الإضافات';
    end if;

    perform public.pay_order(v_order.id, _payment_method);
    v_count := v_count + 1;
  end loop;

  if v_count <> v_expected then
    raise exception 'لم تكتمل عملية تحصيل الطاولة';
  end if;

  return v_count;
end;
$function$;

revoke all on function public.pay_table_orders(uuid, uuid, text, uuid[], text)
  from public, anon;
grant execute on function public.pay_table_orders(uuid, uuid, text, uuid[], text)
  to authenticated;

commit;
