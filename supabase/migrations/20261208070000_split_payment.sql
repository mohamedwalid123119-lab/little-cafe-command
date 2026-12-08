-- Split payment: one order paid with more than one method (cash plus card).
-- The parts are stored per order in order_payments so the drawer can be
-- reconciled against the cash part alone, and orders.payment_method says 'split'.

begin;

create table if not exists public.order_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  order_id uuid not null references public.orders(id) on delete cascade,
  method text not null check (method in ('cash','card','wallet','other')),
  amount numeric(14,2) not null check (amount > 0),
  cash_session_id uuid,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_order_payments_order on public.order_payments(order_id);

alter table public.order_payments enable row level security;

drop policy if exists order_payments_read on public.order_payments;
create policy order_payments_read on public.order_payments
  for select to authenticated
  using (public.has_module(tenant_id, 'pos') or public.has_module(tenant_id, 'reports'));

CREATE OR REPLACE FUNCTION public.pay_order_split(_order uuid, _payments jsonb)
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
  if jsonb_typeof(_payments) is distinct from 'array' or jsonb_array_length(_payments) = 0 then
    raise exception 'حدد طريقة دفع واحدة على الأقل';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(_payments) p
    where coalesce(p->>'method', '') not in ('cash', 'card', 'wallet', 'other')
       or coalesce((p->>'amount')::numeric, 0) <= 0
  ) then
    raise exception 'طريقة الدفع أو المبلغ غير صحيح';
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

  if round((select coalesce(sum((p->>'amount')::numeric), 0) from jsonb_array_elements(_payments) p), 2)
     <> round(v_order.total, 2) then
    raise exception 'مجموع الدفعات لازم يساوي إجمالي الفاتورة';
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
  insert into public.order_payments (
    tenant_id, branch_id, order_id, method, amount, cash_session_id, created_by
  )
  select v_order.tenant_id, v_order.branch_id, _order,
         p->>'method', round((p->>'amount')::numeric, 2), v_order.cash_session_id, v_uid
  from jsonb_array_elements(_payments) p;

  update public.orders
  set
    status = case
      when v_order.barista_status = 'accepted'
       and v_order.barista_preparation_status = 'ready' then 'completed'
      else 'pending'
    end,
    payment_status = 'paid',
    payment_method = 'split',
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

revoke all on function public.pay_order_split(uuid, jsonb) from public, anon;
grant execute on function public.pay_order_split(uuid, jsonb) to authenticated, service_role;

commit;
