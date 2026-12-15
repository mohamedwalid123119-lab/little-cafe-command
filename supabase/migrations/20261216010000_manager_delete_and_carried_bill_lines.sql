-- Two delete paths that refused work the till legitimately asked for.
--
-- 1. Deleting a whole bill: soft_delete_order refuses any bill the barista has
--    accepted, for everybody. That is right for the till, which should not pull a
--    round out from under the bar, but it also blocked the owner and managers -
--    every open bill at the King sits at barista_status = 'accepted', so nobody
--    there could delete one. The refusal now applies to everyone below manager.
--
-- 2. Removing one line from a carried bill: remove_order_item refused every bill
--    with no open shift, including a bill carried to "the next shift", whose
--    cash_session_id is null by design. Such a bill is moved onto the branch's
--    open shift first, exactly as pay_order now does; a bill on a shift that has
--    actually closed still refuses.

begin;

CREATE OR REPLACE FUNCTION public.soft_delete_order(_order uuid, _reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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

  -- Who is the manager of this bill. Both the paid branch and the barista guard
  -- below need it, so it is settled once here.
  v_is_manager := v_is_support OR EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.tenant_id = v_order.tenant_id
      AND m.user_id = v_uid
      AND m.is_active
      AND m.role::text IN ('owner','manager')
      AND (m.role::text = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_order.branch_id)
  );

  IF v_order.payment_status = 'paid' THEN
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

    -- The bar has the round in front of it, so the till cannot pull the bill out
    -- from under it. The owner or a manager can: they are the one the customer
    -- argues with, and they are the one deciding the bill is gone. Everyone else
    -- keeps today's refusal.
    IF v_order.barista_status = 'accepted' AND NOT v_is_manager THEN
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

  v_disc := least(greatest(coalesce(v_order.discount, 0), 0), v_sub);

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

commit;
