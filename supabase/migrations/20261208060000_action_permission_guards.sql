-- Action permissions on the money actions that already have a database function.
-- collect payment (pay_order) and void a paid order (void_order) now ask
-- can_perform_action for the signed-in role, so hiding the button is not the guard.

begin;

CREATE OR REPLACE FUNCTION public.pay_order(_order uuid, _payment_method text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  perform public.require_action(v_order.tenant_id, 'collect_payment');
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
  if v_order.order_source = 'qr' and v_order.online_order_status = 'cancelled' then
    raise exception 'لا يمكن تحصيل طلب أونلاين ملغي';
  end if;
  if v_order.order_source = 'qr' and v_order.online_order_status is distinct from 'sent' then
    raise exception 'يجب إرسال طلب الأونلاين للباريستا أولاً';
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
    order_item_id,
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
    oi.id,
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
  group by oi.id, c.ingredient_id, i.cost_per_base_unit
  having round(sum(c.quantity), 3) > 0;
  update public.order_items oi
  set unit_cost = round(s.total_cost / nullif(oi.quantity, 0), 8)
  from (
    select
      m.order_item_id as item_id,
      sum(a.quantity * a.unit_cost) as total_cost
    from public.inventory_movements m
    join public.inventory_cost_allocations a on a.movement_id = m.id
    where m.reference_id = _order
      and m.tenant_id = v_order.tenant_id
      and m.movement_type = 'sale'
      and m.order_item_id is not null
    group by m.order_item_id
  ) s
  where oi.id = s.item_id
    and oi.tenant_id = v_order.tenant_id;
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

CREATE OR REPLACE FUNCTION public.void_order(_order uuid, _reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  perform public.require_action(o.tenant_id, 'void_paid_order');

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

commit;
