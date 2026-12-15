-- A paid ticket is still made, marked ready and delivered at the station.
--
-- order_item_guard refuses any write to the lines of a paid or closed order. That
-- is right for money and goods: a paid bill's items cannot be edited. But the
-- station's own tracking on a line (when it was sent, when it was made) is not an
-- edit of the bill, and a cafe collects payment at the till before the bar makes
-- the drink, so the ready press lands on a paid order. Without this, marking a
-- round ready on a paid ticket would raise and the kitchen would stall.
--
-- The guard now lets an update through when nothing but the tracking columns
-- changed. The comparison is done on the row's jsonb, so this migration is safe
-- to apply before or after the round columns exist.

begin;

create or replace function public.order_item_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_status text;
  v_payment_status text;
  v_order_id uuid;
begin
  if current_setting('cafeos.refund_write', true) = 'on' and tg_op = 'UPDATE'
     and exists (
       select 1
       from public.orders o
       join public.memberships m on m.tenant_id = o.tenant_id
       where o.id = old.order_id
         and m.user_id = auth.uid()
         and m.is_active
         and m.role::text in ('owner', 'manager')
     ) then
    return new;
  end if;

  if tg_op = 'DELETE' then
    v_order_id := old.order_id;
  else
    v_order_id := new.order_id;
  end if;

  select o.status, o.payment_status
    into v_status, v_payment_status
  from public.orders o
  where o.id = v_order_id;

  if not found then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  -- The station's tracking on a line is not an edit of the bill. Everything that
  -- carries money or goods is compared explicitly: line_total is a generated
  -- column and reads null in a BEFORE trigger, so it is left out of the check.
  if tg_op = 'UPDATE'
     and new.order_id = old.order_id
     and new.tenant_id = old.tenant_id
     and new.product_id = old.product_id
     and new.variant_id = old.variant_id
     and new.product_name = old.product_name
     and new.quantity = old.quantity
     and new.unit_price = old.unit_price
     and new.unit_cost is not distinct from old.unit_cost
     and new.notes is not distinct from old.notes
     and new.station is not distinct from old.station
     and new.refunded_quantity = old.refunded_quantity then
    return new;
  end if;

  if v_payment_status = 'paid' or v_status in ('completed', 'cancelled', 'refunded') then
    raise exception 'لا يمكن تعديل أصناف طلب مدفوع أو مغلق';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

commit;
