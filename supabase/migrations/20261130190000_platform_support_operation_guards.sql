-- Platform support session hardening and audit visibility.
-- This migration runs after the order workflow and support-session migrations.

DO $preflight$
BEGIN
  IF to_regprocedure('public.platform_admin_has_support_session(uuid)') IS NULL
     OR to_regprocedure('public.platform_admin_has_operational_support_session(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Platform support session helpers are required before this migration';
  END IF;
  IF to_regclass('public.order_events') IS NULL THEN
    RAISE EXCEPTION 'public.order_events is required before this migration';
  END IF;
END;
$preflight$;

-- Authenticated users can only query their own role. Trusted backend calls without a user JWT retain existing behavior.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    _user_id IS NOT NULL
    AND (
      (SELECT auth.uid()) IS NULL
      OR _user_id = (SELECT auth.uid())
    )
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = _user_id
        AND ur.role = _role
    );
$function$;

-- A support session can read audit records for its own tenant only.
DROP POLICY IF EXISTS platform_support_read_audit_logs ON public.audit_logs;
CREATE POLICY platform_support_read_audit_logs
ON public.audit_logs
FOR SELECT
TO authenticated
USING (
  tenant_id IS NOT NULL
  AND public.platform_admin_has_support_session(tenant_id)
);

-- Order event history is visible to support only for the active tenant.
ALTER TABLE public.order_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_support_read_order_events ON public.order_events;
CREATE POLICY platform_support_read_order_events
ON public.order_events
FOR SELECT
TO authenticated
USING (public.platform_admin_has_support_session(tenant_id));

-- Preserve the existing FIFO stock-restoration and cancellation safeguards.
-- Operational support may bypass tenant membership and subscription write gates;
-- order-state, cash-session, reason, and FIFO restoration checks remain enforced.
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

  if o.status <> 'completed' then
    raise exception 'الطلب ليس مكتملاً';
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
