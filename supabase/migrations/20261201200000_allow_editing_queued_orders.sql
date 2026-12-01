-- Permit safe revisions while a request is queued for the barista.
-- The edit RPC and barista response RPC both lock the order row. If acceptance
-- wins first, editing is rejected; if editing wins first, the order is reset
-- to not_sent and the cashier explicitly sends the revised order again.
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
$function$
;

CREATE OR REPLACE FUNCTION public.update_draft_order(_order uuid, _items jsonb, _order_type text DEFAULT NULL::text, _table_label text DEFAULT NULL::text, _discount numeric DEFAULT NULL::numeric, _notes text DEFAULT NULL::text)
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
    _order, _items, _order_type, _table_label, _discount, _notes
  );
END;
$function$
;
