-- Decouple POS collection from barista acceptance and preparation.
-- Payment is recorded immediately; fulfillment remains pending until ready.
begin;

create or replace function public.pay_order(_order uuid, _payment_method text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_number bigint;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if coalesce(_payment_method, '') not in ('cash', 'card', 'wallet', 'other') then
    raise exception 'طريقة الدفع غير صحيحة';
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
    raise exception 'ليس لديك صلاحية إتمام البيع';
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
    raise exception 'ليس لديك صلاحية تحصيل هذا الطلب';
  end if;

  if v_order.status <> 'pending'
     or v_order.payment_status is distinct from 'unpaid' then
    raise exception 'الطلب مدفوع أو مغلق بالفعل';
  end if;

  if v_order.barista_status = 'rejected' then
    raise exception 'الباريستا رفض الطلب؛ راجع الطلب قبل التحصيل';
  end if;

  if v_order.cash_session_id is null or not exists (
    select 1
    from public.cash_sessions cs
    where cs.id = v_order.cash_session_id
      and cs.tenant_id = v_order.tenant_id
      and cs.branch_id = v_order.branch_id
      and cs.status = 'open'
  ) then
    raise exception 'وردية الطلب مغلقة؛ لا يمكن تحصيله على هذه الوردية';
  end if;

  if not exists (
    select 1
    from public.order_items oi
    where oi.order_id = _order
      and oi.tenant_id = v_order.tenant_id
  ) then
    raise exception 'لا يمكن تحصيل طلب بدون أصناف';
  end if;

  v_number := v_order.order_number;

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
    v_order.tenant_id,
    v_order.branch_id,
    c.ingredient_id,
    'sale',
    -round(sum(c.quantity), 3),
    i.cost_per_base_unit,
    _order,
    'بيع طلب #' || v_number,
    v_uid
  from public.order_items oi
  join public.product_variants v
    on v.id = oi.variant_id
   and v.tenant_id = v_order.tenant_id
  cross join lateral public.recipe_consumption(
    v.recipe_id,
    oi.quantity
  ) c
  join public.ingredients i
    on i.id = c.ingredient_id
   and i.tenant_id = v_order.tenant_id
  where oi.order_id = _order
    and oi.tenant_id = v_order.tenant_id
    and v.recipe_id is not null
  group by c.ingredient_id, i.cost_per_base_unit
  having round(sum(c.quantity), 3) > 0;

  update public.orders
  set
    status = case
      when v_order.barista_status = 'accepted'
       and v_order.barista_preparation_status = 'ready' then 'completed'
      else 'pending'
    end,
    payment_status = 'paid',
    payment_method = _payment_method,
    paid_at = now(),
    updated_at = now()
  where id = _order
    and tenant_id = v_order.tenant_id
    and status = 'pending'
    and payment_status = 'unpaid';

  if not found then
    raise exception 'تعذر إتمام عملية الدفع';
  end if;

  return _order;
end;
$function$;

revoke execute on function public.pay_order(uuid, text) from public, anon;
grant execute on function public.pay_order(uuid, text) to authenticated;

create or replace function public.pay_table_orders(
  _tenant uuid,
  _branch uuid,
  _table_label text,
  _order_ids uuid[],
  _payment_method text
)
returns integer
language plpgsql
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
     or coalesce(array_length(_order_ids, 1), 0) > 100 then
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
    perform public.pay_order(v_order.id, _payment_method);
    v_count := v_count + 1;
  end loop;

  if v_count <> v_expected then
    raise exception 'لم تكتمل عملية تحصيل الطاولة';
  end if;

  return v_count;
end;
$function$;

revoke execute on function public.pay_table_orders(uuid, uuid, text, uuid[], text) from public, anon;
grant execute on function public.pay_table_orders(uuid, uuid, text, uuid[], text) to authenticated;

create or replace function public.set_barista_preparation_status(
  _order uuid,
  _status text
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_order_status text;
  v_payment_status text;
  v_barista_status text;
  v_preparation_status text;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if _status is distinct from 'ready' then
    raise exception 'حالة التحضير المطلوبة غير صحيحة';
  end if;

  select
    o.tenant_id,
    o.branch_id,
    o.status,
    o.payment_status,
    o.barista_status,
    o.barista_preparation_status
  into
    v_tenant,
    v_branch,
    v_order_status,
    v_payment_status,
    v_barista_status,
    v_preparation_status
  from public.orders o
  where o.id = _order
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
         and m.role::text = 'barista'
         and (m.branch_id is null or m.branch_id = v_branch)
     ) then
    raise exception 'ليس لديك صلاحية تحديث حالة التحضير';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_order_status <> 'pending'
     or v_barista_status <> 'accepted'
     or v_preparation_status <> 'preparing' then
    raise exception 'لا يمكن إنهاء تحضير هذا الطلب في حالته الحالية';
  end if;

  update public.orders
  set barista_preparation_status = 'ready',
      status = case when v_payment_status = 'paid' then 'completed' else 'pending' end,
      barista_preparation_updated_at = now(),
      updated_at = now()
  where id = _order;

  insert into public.order_events (
    tenant_id,
    branch_id,
    order_id,
    actor_id,
    event_type,
    details
  )
  values (
    v_tenant,
    v_branch,
    _order,
    v_uid,
    'barista_preparation_status_changed',
    jsonb_build_object(
      'from', v_preparation_status,
      'to', 'ready'
    )
  );

  return 'ready';
end;
$function$;

revoke execute on function public.set_barista_preparation_status(uuid, text) from public, anon;
grant execute on function public.set_barista_preparation_status(uuid, text) to authenticated;

create or replace function public.respond_to_barista_order(
  _order uuid,
  _decision text,
  _reason text default null
)
returns void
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
  v_reason text := nullif(trim(coalesce(_reason, '')), '');
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if _decision not in ('accepted', 'rejected') then
    raise exception 'قرار غير صحيح';
  end if;

  if _decision = 'rejected'
     and (v_reason is null or char_length(v_reason) > 500) then
    raise exception 'اكتب سبب الرفض بحد أقصى 500 حرف';
  end if;

  select
    o.tenant_id,
    o.branch_id,
    o.status,
    o.payment_status,
    o.barista_status
  into
    v_tenant,
    v_branch,
    v_status,
    v_payment_status,
    v_barista_status
  from public.orders o
  where o.id = _order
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
      and m.role::text = 'barista'
      and (
        m.branch_id is null
        or m.branch_id = v_branch
      )
  ) then
    raise exception 'ليس لديك صلاحية التعامل مع هذا الطلب';
  end if;

  if not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_status <> 'pending'
     or v_barista_status <> 'sent' then
    raise exception 'الطلب لم يعد متاحاً للاستجابة';
  end if;

  if _decision = 'rejected' and v_payment_status = 'paid' then
    raise exception 'الفاتورة محصلة بالفعل؛ لا يمكن رفض الطلب بعد التحصيل. راجع المدير لإجراء الإلغاء أو الاسترداد';
  end if;

  update public.orders
  set
    barista_status = _decision,
    barista_rejection_reason =
      case when _decision = 'rejected' then v_reason else null end,
    barista_responded_at = now(),
    updated_at = now()
  where id = _order;
end;
$function$;

revoke execute on function public.respond_to_barista_order(uuid, text, text) from public, anon;
grant execute on function public.respond_to_barista_order(uuid, text, text) to authenticated;

-- Paid-but-unprepared orders can also be cancelled by a manager.
-- Keep the same FIFO restoration routine and authorization safeguards.
create or replace function public.void_order(
  _order uuid,
  _reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  o public.orders%rowtype;
  v_move record;
  v_alloc record;
  v_allocated numeric(14,3);
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select *
  into o
  from public.orders
  where id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(o.tenant_id)
     and (
       not exists (
         select 1
         from public.memberships
         where tenant_id = o.tenant_id
           and user_id = v_uid
           and is_active
           and role in ('owner', 'manager')
       )
       or not public.tenant_is_writable(o.tenant_id)
     ) then
    raise exception 'إلغاء الطلبات متاح للمالك أو المدير فقط';
  end if;

  if o.status not in ('pending', 'completed')
     or o.payment_status is distinct from 'paid' then
    raise exception 'الطلب ليس مدفوعاً وقابلاً للإلغاء';
  end if;

  if o.cash_session_id is not null
     and exists (
       select 1
       from public.cash_sessions
       where id = o.cash_session_id
         and status = 'closed'
     ) then
    raise exception 'لا يمكن إلغاء طلب في وردية مغلقة';
  end if;

  if _reason is null or char_length(trim(_reason)) < 2 then
    raise exception 'اكتب سبب الإلغاء';
  end if;

  -- Verify that every historical sale movement has complete FIFO allocations.
  for v_move in
    select m.id, m.quantity
    from public.inventory_movements m
    where m.reference_id = _order
      and m.movement_type = 'sale'
    order by m.created_at, m.id
  loop
    select coalesce(sum(a.quantity), 0)
    into v_allocated
    from public.inventory_cost_allocations a
    where a.movement_id = v_move.id;

    if v_allocated <> abs(v_move.quantity) then
      raise exception
        'لا يمكن إلغاء الطلب: تخصيصات FIFO غير مكتملة لحركة المخزون %',
        v_move.id;
    end if;
  end loop;

  -- Restore each allocation to the same source layer.
  for v_move in
    select m.id
    from public.inventory_movements m
    where m.reference_id = _order
      and m.movement_type = 'sale'
    order by m.created_at, m.id
  loop
    for v_alloc in
      select a.cost_layer_id, a.quantity
      from public.inventory_cost_allocations a
      where a.movement_id = v_move.id
      order by a.cost_layer_id
    loop
      update public.inventory_cost_layers
      set remaining_quantity = remaining_quantity + v_alloc.quantity
      where id = v_alloc.cost_layer_id
        and remaining_quantity + v_alloc.quantity <= original_quantity;

      if not found then
        raise exception 'تعذر استعادة طبقة تكلفة المخزون';
      end if;
    end loop;
  end loop;

  update public.orders
  set status = 'cancelled',
      notes = left(
        concat_ws(' | ', notes, 'إلغاء: ' || trim(_reason)),
        500
      )
  where id = _order;

  -- Restore physical stock without creating duplicate cost layers.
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
    m.tenant_id,
    m.branch_id,
    m.ingredient_id,
    'adjustment',
    -m.quantity,
    m.unit_cost,
    _order,
    'إرجاع مخزون لإلغاء طلب #' || o.order_number,
    v_uid
  from public.inventory_movements m
  where m.reference_id = _order
    and m.movement_type = 'sale';

end;
$function$;

revoke execute on function public.void_order(uuid, text) from public, anon;
grant execute on function public.void_order(uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION public.soft_delete_order(
  _order uuid,
  _reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_is_support boolean;
  v_is_manager boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول أولاً';
  END IF;

  IF _reason IS NULL OR char_length(btrim(_reason)) < 3 OR char_length(_reason) > 500 THEN
    RAISE EXCEPTION 'اكتب سبب الحذف من 3 إلى 500 حرف';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = _order
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الطلب غير موجود';
  END IF;

  IF v_order.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'الطلب موجود بالفعل في المحذوفات';
  END IF;

  v_is_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);

  IF v_order.payment_status = 'paid' THEN
    v_is_manager := v_is_support OR EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = v_order.tenant_id
        AND m.user_id = v_uid
        AND m.is_active
        AND m.role::text IN ('owner','manager')
        AND (m.role::text = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_order.branch_id)
    );

    IF NOT v_is_manager THEN
      RAISE EXCEPTION 'حذف الفاتورة المدفوعة متاح للمالك أو المدير فقط';
    END IF;

    -- Existing routine validates FIFO allocations, restores stock and blocks
    -- voiding against a closed shift. It also marks the order cancelled.
    PERFORM public.void_order(_order, _reason);
  ELSE
    IF v_order.status NOT IN ('draft','pending')
       OR v_order.payment_status IS DISTINCT FROM 'unpaid' THEN
      RAISE EXCEPTION 'لا يمكن حذف هذا الطلب بهذه الحالة';
    END IF;

    IF NOT v_is_support AND (
      NOT public.can_write(v_order.tenant_id, 'pos')
      OR NOT EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.tenant_id = v_order.tenant_id
          AND m.user_id = v_uid
          AND m.is_active
          AND m.role::text IN ('owner','manager','cashier')
          AND (m.role::text = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_order.branch_id)
      )
    ) THEN
      RAISE EXCEPTION 'ليس لديك صلاحية حذف هذا الطلب';
    END IF;

    IF v_order.barista_status = 'accepted' THEN
      RAISE EXCEPTION 'لا يمكن حذف طلب قبله الباريستا';
    END IF;

    IF v_order.cash_session_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.cash_sessions cs
      WHERE cs.id = v_order.cash_session_id AND cs.status = 'closed'
    ) THEN
      RAISE EXCEPTION 'لا يمكن حذف طلب تابع لوردية مغلقة';
    END IF;
  END IF;

  UPDATE public.orders
  SET deleted_at = now(),
      deleted_by = v_uid,
      notes = left(concat_ws(' | ', notes, 'سبب الحذف: ' || btrim(_reason)), 500),
      updated_at = now()
  WHERE id = _order AND tenant_id = v_order.tenant_id;
END;
$function$;

revoke execute on function public.soft_delete_order(uuid, text) from public, anon;
grant execute on function public.soft_delete_order(uuid, text) to authenticated;

commit;
