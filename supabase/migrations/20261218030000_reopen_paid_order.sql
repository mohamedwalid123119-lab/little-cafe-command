-- A table that was collected by mistake can be opened again, by an owner or a
-- manager, without touching the money already taken.
--
-- The paid bill is never edited: its lines, its payment and the shift it was
-- paid in stay exactly as they were, so the day's sales and the shift report do
-- not move. Reopening creates the table's next ticket on the shift that is open
-- now, empty, pointing back at the bill it continues. Whatever the guest orders
-- from that point is its own ticket and is collected on its own, which is the
-- only reading that cannot charge the guest twice or un-sell what was sold.
--
-- A closed shift is no obstacle: the new ticket lands on the open shift, and the
-- old bill keeps counting in the shift it was paid in. With no open shift there
-- is nowhere to put the new ticket, so the call is refused with that reason.
--
-- Refused on a bill that carries a refund: the money has already partly gone
-- back, and continuing it would leave two records of the same sale.

begin;

alter table public.orders
  add column if not exists reopened_from_order_id uuid;

alter table public.orders
  drop constraint if exists orders_reopened_from_order_fkey;

alter table public.orders
  add constraint orders_reopened_from_order_fkey
  foreign key (reopened_from_order_id) references public.orders(id) on delete set null;

create index if not exists orders_reopened_from_idx
  on public.orders (reopened_from_order_id)
  where reopened_from_order_id is not null;

comment on column public.orders.reopened_from_order_id is
  'The paid bill this ticket continues after the table was reopened by an owner or manager. The old bill keeps its payment and its shift.';

insert into public.action_permissions (action, allowed_roles, description) values
  ('reopen_paid_order', array['owner','manager'], 'إعادة فتح ترابيزة أو فاتورة مدفوعة')
on conflict (action) do nothing;

create or replace function public.reopen_paid_order(_order uuid, _reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_session uuid;
  v_new uuid;
  v_number bigint;
  v_open_ticket bigint;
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

  if v_order.deleted_at is not null then
    raise exception 'الطلب محذوف';
  end if;

  perform public.require_action(v_order.tenant_id, 'reopen_paid_order');

  if _reason is null or char_length(btrim(_reason)) < 3 then
    raise exception 'اكتب سبب إعادة الفتح';
  end if;

  if coalesce(v_order.payment_status, '') <> 'paid'
     or v_order.status in ('cancelled', 'voided') then
    raise exception 'إعادة الفتح متاحة لفاتورة مدفوعة فقط';
  end if;

  if coalesce(v_order.refunded_amount, 0) <> 0
     or exists (select 1 from public.order_refunds r where r.order_id = _order) then
    raise exception 'الفاتورة فيها مرتجع؛ سجّل مرتجع كامل وابدأ فاتورة جديدة بدل إعادة الفتح';
  end if;

  -- A table cannot hold two open tickets at once. Same lock key the till takes
  -- before it opens one, so the two paths cannot both decide the table is free.
  if v_order.order_type = 'dine_in' then
    perform pg_advisory_xact_lock(
      hashtextextended(
        v_order.tenant_id::text || ':' || v_order.branch_id::text || ':' ||
        public.normalize_table_label(v_order.table_label),
        0
      )
    );

    select o.order_number
      into v_open_ticket
    from public.orders o
    where o.tenant_id = v_order.tenant_id
      and o.branch_id = v_order.branch_id
      and o.order_type = 'dine_in'
      and o.deleted_at is null
      and o.status not in ('cancelled', 'voided')
      and coalesce(o.payment_status, 'unpaid') <> 'paid'
      and public.normalize_table_label(o.table_label) = public.normalize_table_label(v_order.table_label)
    order by o.created_at desc
    limit 1;

    if v_open_ticket is not null then
      raise exception 'الترابيزة مفتوحة بالفعل على فاتورة #%', v_open_ticket;
    end if;
  end if;

  select cs.id
    into v_session
  from public.cash_sessions cs
  where cs.tenant_id = v_order.tenant_id
    and cs.branch_id = v_order.branch_id
    and cs.status = 'open'
  order by cs.opened_at desc
  limit 1
  for update;

  if v_session is null then
    raise exception 'افتح وردية أولاً؛ الترابيزة بتتفتح من جديد على الوردية الحالية';
  end if;

  insert into public.orders (
    tenant_id, branch_id, cash_session_id, order_type, status,
    subtotal, discount, tax, service, total, payment_method, notes,
    created_by, payment_status, paid_at, table_label, reopened_from_order_id
  )
  values (
    v_order.tenant_id, v_order.branch_id, v_session, v_order.order_type, 'pending',
    0, 0, 0, 0, 0, null, null,
    v_uid, 'unpaid', null, v_order.table_label, v_order.id
  )
  returning id, order_number into v_new, v_number;

  insert into public.action_audit_log (
    tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data, summary
  )
  values (
    v_order.tenant_id, v_uid, 'reopen_paid_order', 'order', v_order.id,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'payment_status', v_order.payment_status,
      'cash_session_id', v_order.cash_session_id,
      'table_label', v_order.table_label,
      'total', v_order.total
    ),
    jsonb_build_object(
      'new_order_id', v_new,
      'new_order_number', v_number,
      'cash_session_id', v_session,
      'reason', btrim(_reason)
    ),
    'إعادة فتح ترابيزة/فاتورة مدفوعة — السبب: ' || btrim(_reason)
  );

  return jsonb_build_object(
    'order_id', v_new,
    'order_number', v_number,
    'table_label', v_order.table_label,
    'cash_session_id', v_session,
    'reopened_from', v_order.id,
    'reopened_from_number', v_order.order_number
  );
end;
$function$;

revoke all on function public.reopen_paid_order(uuid, text) from public, anon;
grant execute on function public.reopen_paid_order(uuid, text) to authenticated, service_role;

commit;
