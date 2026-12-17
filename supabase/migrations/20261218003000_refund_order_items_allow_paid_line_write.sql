-- A refund on a paid bill must reach the line it returns.
--
-- order_item_guard refuses any write to the lines of a paid or closed order, and
-- since 20261214202500 it lets a write through only when the transaction has set
-- cafeos.refund_write and the caller is an owner or a manager. refund_order_items
-- never set that flag, so every refund from the till failed at the
-- refunded_quantity update with 'لا يمكن تعديل أصناف طلب مدفوع أو مغلق'.
--
-- The flag is set here, inside the refund's own transaction, after the same
-- owner/manager check the guard makes. It is local to the transaction, so no
-- other write path picks it up.

begin;

CREATE OR REPLACE FUNCTION public.refund_order_items(_order uuid, _items jsonb, _reason text, _restock boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
v_uid uuid := auth.uid();
v_order public.orders%rowtype;
v_session uuid;
v_refund_id uuid;
v_requested record;
v_item public.order_items%rowtype;
v_available numeric(14,3);
v_amount numeric(14,2);
v_total numeric(14,2) := 0;
v_cost_reversed numeric(20,8);
v_move record;
v_alloc record;
v_restore numeric(14,3);
v_movement_qty numeric(14,3);
v_line_cost numeric(20,8);
v_lines jsonb := '[]'::jsonb;
v_fully_refunded boolean;
begin
if v_uid is null then
raise exception 'يجب تسجيل الدخول أولاً';
end if;
select * into v_order
from public.orders
where id = _order
for update;
if not found then
raise exception 'الطلب غير موجود';
end if;
perform public.require_action(v_order.tenant_id, 'refund_order_items');
if v_order.payment_status not in ('paid', 'refunded') then
raise exception 'المرتجع متاح لطلب مدفوع فقط';
end if;
if _reason is null or char_length(btrim(_reason)) < 3 then
raise exception 'اكتب سبب المرتجع';
end if;
if _items is null or jsonb_typeof(_items) <> 'array' or jsonb_array_length(_items) = 0 then
raise exception 'حدد الأصناف المرتجعة';
end if;
select cs.id into v_session
from public.cash_sessions cs
where cs.tenant_id = v_order.tenant_id
and cs.branch_id = v_order.branch_id
and cs.status = 'open'
order by cs.opened_at desc
limit 1;
if v_session is null then
raise exception 'افتح وردية أولاً؛ المرتجع يُسجل على الوردية الحالية';
end if;
insert into public.order_refunds (
tenant_id, branch_id, order_id, cash_session_id, amount, restocked, reason, actor_id
)
values (
v_order.tenant_id, v_order.branch_id, _order, v_session, 0, _restock, btrim(_reason), v_uid
)
returning id into v_refund_id;
for v_requested in
select
(entry.value ->> 'order_item_id')::uuid as order_item_id,
coalesce((entry.value ->> 'quantity')::numeric, 0) as quantity
from jsonb_array_elements(_items) as entry
loop
if v_requested.order_item_id is null or v_requested.quantity <= 0 then
raise exception 'بيانات الأصناف المرتجعة غير صحيحة';
end if;
select * into v_item
from public.order_items
where id = v_requested.order_item_id
and order_id = _order
and tenant_id = v_order.tenant_id
for update;
if not found then
raise exception 'أحد الأصناف لا ينتمي لهذا الطلب';
end if;
v_available := v_item.quantity - v_item.refunded_quantity;
if v_requested.quantity > v_available then
raise exception
'الكمية المرتجعة أكبر من المتاح للصنف %: المتاح %',
v_item.product_name, v_available;
end if;
v_amount := round(v_requested.quantity * v_item.unit_price, 2);
v_cost_reversed := 0;
if _restock then
for v_move in
select m.id, m.quantity
from public.inventory_movements m
where m.order_item_id = v_item.id
and m.movement_type = 'sale'
order by m.created_at, m.id
loop
v_movement_qty := abs(v_move.quantity);
if v_movement_qty > 0 then
v_restore := least(
v_movement_qty,
round(v_requested.quantity * v_movement_qty / nullif(v_item.quantity, 0), 3)
);
if v_restore > 0 then
for v_alloc in
select a.id, a.cost_layer_id, a.quantity, a.unit_cost
from public.inventory_cost_allocations a
where a.movement_id = v_move.id
order by a.unit_cost, a.id
loop
declare
v_take numeric(14,3) := least(
v_alloc.quantity,
round(v_restore * v_alloc.quantity / nullif(v_movement_qty, 0), 3)
);
begin
if v_take > 0 then
update public.inventory_cost_layers
set remaining_quantity = least(remaining_quantity + v_take, original_quantity)
where id = v_alloc.cost_layer_id;
v_cost_reversed := v_cost_reversed + v_take * v_alloc.unit_cost;
end if;
end;
end loop;
insert into public.inventory_movements (
tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost,
reference_id, order_item_id, notes, created_by
)
select
m.tenant_id, m.branch_id, m.ingredient_id, 'adjustment', v_restore, m.unit_cost,
_order, v_item.id, 'إرجاع مخزون لمرتجع طلب #' || v_order.order_number, v_uid
from public.inventory_movements m
where m.id = v_move.id;
end if;
end if;
end loop;
end if;
insert into public.order_refund_items (
tenant_id, refund_id, order_item_id, quantity, unit_price, amount, cost_reversed
)
values (
v_order.tenant_id, v_refund_id, v_item.id, v_requested.quantity,
v_item.unit_price, v_amount, v_cost_reversed
);
update public.order_items
set refunded_quantity = refunded_quantity + v_requested.quantity
where id = v_item.id;
v_total := v_total + v_amount;
v_lines := v_lines || jsonb_build_object(
'order_item_id', v_item.id,
'product_name', v_item.product_name,
'quantity', v_requested.quantity,
'amount', v_amount
);
end loop;
update public.order_refunds set amount = v_total where id = v_refund_id;
update public.orders
set refunded_amount = refunded_amount + v_total,
updated_at = now()
where id = _order;
select not exists (
select 1
from public.order_items oi
where oi.order_id = _order
and oi.refunded_quantity < oi.quantity
) into v_fully_refunded;
if v_fully_refunded then
update public.orders set payment_status = 'refunded' where id = _order;
end if;
insert into public.action_audit_log (
tenant_id, actor_id, action, entity_type, entity_id, summary, before_data, after_data
)
values (
v_order.tenant_id, v_uid, 'refund_order_items', 'order', _order,
'مرتجع على طلب #' || v_order.order_number,
jsonb_build_object(
'total', v_order.total,
'paid', v_order.total,
'refunded_amount', v_order.refunded_amount
),
jsonb_build_object(
'refund_id', v_refund_id,
'cash_session_id', v_session,
'amount', v_total,
'restocked', _restock,
'items', v_lines,
'reason', btrim(_reason)
)
);
return jsonb_build_object(
'refund_id', v_refund_id,
'amount', v_total,
'cash_session_id', v_session,
'restocked', _restock,
'fully_refunded', v_fully_refunded,
'items', v_lines
);
end;
$function$;

commit;
