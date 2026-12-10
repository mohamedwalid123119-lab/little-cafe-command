-- Paying one bill with more than one method, and a shift close that adds up.
--
-- The till already had pay_order_split and order_payments for a cash+card bill,
-- but only split bills wrote parts, and the drawer counted cash from
-- orders.payment_method, so the cash part of a split bill never reached the
-- expected cash. Every collection now writes its parts, the drawer and the shift
-- report read those parts, and the method list covers what an Egyptian cafe
-- actually takes: cash, InstaPay, card, wallet, bank transfer, other.

begin;

-- 1. The method list ---------------------------------------------------------

alter table public.order_payments
  add column if not exists reference text,
  add column if not exists recorded_source text not null default 'till';

alter table public.order_payments
  drop constraint if exists order_payments_method_check;
alter table public.order_payments
  add constraint order_payments_method_check
  check (method in ('cash', 'instapay', 'card', 'wallet', 'bank_transfer', 'other'));

alter table public.order_payments
  drop constraint if exists order_payments_recorded_source_check;
alter table public.order_payments
  add constraint order_payments_recorded_source_check
  check (recorded_source in ('till', 'backfill'));

-- The bill's own summary column: widen whatever check the live database has on
-- it, and never invent one on a database that has none.
do $widen$
declare
  v_name text;
begin
  for v_name in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.orders'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%payment_method%'
  loop
    execute format('alter table public.orders drop constraint %I', v_name);
  end loop;

  alter table public.orders
    add constraint orders_payment_method_check
    check (
      payment_method is null
      or payment_method in ('cash', 'instapay', 'card', 'wallet', 'bank_transfer', 'other', 'split')
    );
end
$widen$;

-- Where an offline sale was taken, so a bill captured before this shift opened
-- can be shown as late instead of looking like it happened now.
alter table public.orders
  add column if not exists offline_captured_at timestamptz,
  add column if not exists offline_device text;

-- The method a refund was handed back by: the drawer cannot be honest about a
-- return if it does not know which pocket the money left.
alter table public.order_refunds
  add column if not exists method text;

alter table public.order_refunds
  drop constraint if exists order_refunds_method_check;
alter table public.order_refunds
  add constraint order_refunds_method_check
  check (method is null or method in ('cash', 'instapay', 'card', 'wallet', 'bank_transfer', 'other'));

-- 2. Backfill ---------------------------------------------------------------
-- Every paid bill that has no parts yet gets one, so the drawer and the report
-- read one table for old and new shifts alike. Backfilled rows are marked so a
-- rollback can remove exactly them.

insert into public.order_payments (
  tenant_id, branch_id, order_id, method, amount, cash_session_id, created_by, recorded_source
)
select
  o.tenant_id,
  o.branch_id,
  o.id,
  case
    when o.payment_method in ('cash', 'instapay', 'card', 'wallet', 'bank_transfer', 'other')
      then o.payment_method
    else 'other'
  end,
  round(o.total, 2),
  o.cash_session_id,
  null,
  'backfill'
from public.orders o
where o.deleted_at is null
  and o.total > 0
  and (o.payment_status = 'paid' or (o.status = 'completed' and o.payment_status is null))
  and not exists (
    select 1 from public.order_payments p where p.order_id = o.id
  );

-- 3. Collecting a bill: one method -------------------------------------------

create or replace function public.pay_order(_order uuid, _payment_method text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_number bigint;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;
  if coalesce(_payment_method, '') not in ('cash', 'instapay', 'card', 'wallet', 'bank_transfer', 'other') then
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

  -- The bill's parts, so the drawer and the report read one table whatever the
  -- till used to collect it.
  insert into public.order_payments (
    tenant_id, branch_id, order_id, method, amount, cash_session_id, created_by, recorded_source
  )
  values (
    v_order.tenant_id, v_order.branch_id, _order, _payment_method,
    round(v_order.total, 2), v_order.cash_session_id, v_uid, 'till'
  );
  return _order;
end;
$function$;

revoke all on function public.pay_order(uuid, text) from public, anon;
grant execute on function public.pay_order(uuid, text) to authenticated, service_role;

-- 4. Collecting a bill: a field per method ----------------------------------

create or replace function public.pay_order_split(_order uuid, _payments jsonb)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_number bigint;
  v_parts integer;
  v_method text;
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
    where coalesce(p->>'method', '') not in ('cash', 'instapay', 'card', 'wallet', 'bank_transfer', 'other')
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
    tenant_id, branch_id, order_id, method, amount, cash_session_id, created_by, reference, recorded_source
  )
  select v_order.tenant_id, v_order.branch_id, _order,
         p->>'method',
         round((p->>'amount')::numeric, 2),
         v_order.cash_session_id,
         v_uid,
         nullif(btrim(coalesce(p->>'reference', '')), ''),
         'till'
  from jsonb_array_elements(_payments) p;

  -- One part keeps the bill's own method name, so a plain InstaPay sale is not
  -- filed as a split in every report that groups by method.
  v_parts := jsonb_array_length(_payments);
  select p->>'method' into v_method from jsonb_array_elements(_payments) p limit 1;

  update public.orders
  set
    status = case
      when v_order.barista_status = 'accepted'
       and v_order.barista_preparation_status = 'ready' then 'completed'
      else 'pending'
    end,
    payment_status = 'paid',
    payment_method = case when v_parts = 1 then v_method else 'split' end,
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

begin;

-- 5. The drawer -------------------------------------------------------------
-- Cash in the drawer is the cash part of every bill in the shift, whether that
-- bill was cash alone or one part of a split, minus what was handed back in
-- cash. A fully refunded bill with no refund rows (refunded before this
-- migration) is taken out whole, so the old behaviour survives.

create or replace function public.cash_session_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_cash_in numeric;
  v_cash_back numeric;
begin
  if old.status = 'closed' then
    raise exception 'الوردية مغلقة ولا يمكن تعديلها';
  end if;

  new.tenant_id := old.tenant_id;
  new.branch_id := old.branch_id;
  new.opened_by := old.opened_by;
  new.opened_at := old.opened_at;
  new.opening_balance := old.opening_balance;

  select coalesce(sum(p.amount), 0)
    into v_cash_in
  from public.order_payments p
  join public.orders o on o.id = p.order_id
  where p.cash_session_id = old.id
    and p.tenant_id = old.tenant_id
    and p.branch_id = old.branch_id
    and p.method = 'cash'
    and o.deleted_at is null
    and o.status not in ('cancelled', 'voided')
    and not (
      coalesce(o.payment_status, '') = 'refunded'
      and not exists (select 1 from public.order_refunds r where r.order_id = o.id)
    );

  select coalesce(sum(r.amount), 0)
    into v_cash_back
  from public.order_refunds r
  where r.cash_session_id = old.id
    and r.tenant_id = old.tenant_id
    and r.branch_id = old.branch_id
    and r.method = 'cash';

  new.expected_balance :=
    old.opening_balance
    + v_cash_in
    - v_cash_back
    + coalesce((
        select sum(cm.amount)
        from public.cash_movements cm
        where cm.cash_session_id = old.id
          and cm.tenant_id = old.tenant_id
          and cm.branch_id = old.branch_id
          and cm.movement_type = 'deposit'
      ), 0)
    - coalesce((
        select sum(cm.amount)
        from public.cash_movements cm
        where cm.cash_session_id = old.id
          and cm.tenant_id = old.tenant_id
          and cm.branch_id = old.branch_id
          and cm.movement_type = 'withdrawal'
      ), 0);

  if new.status = 'closed' then
    if new.closing_balance is null or new.closing_balance < 0 then
      raise exception 'يجب إدخال رصيد إغلاق صحيح';
    end if;
    new.closed_by := auth.uid();
    new.closed_at := now();
  else
    new.closing_balance := null;
    new.closed_by := null;
    new.closed_at := null;
  end if;

  return new;
end;
$function$;

revoke all on function public.cash_session_guard() from public, anon, authenticated;

-- 6. The shift, in one call -------------------------------------------------
-- Every screen and the printed report read this instead of adding up a page of
-- 200 orders in the browser: the numbers have to be the shift's, not the page's.

create or replace function public.shift_summary(_session uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_session public.cash_sessions%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select * into v_session
  from public.cash_sessions s
  where s.id = _session;

  if not found then
    raise exception 'الوردية غير موجودة';
  end if;

  if not public.platform_admin_has_operational_support_session(v_session.tenant_id)
     and not public.has_module(v_session.tenant_id, 'pos')
     and not public.has_module(v_session.tenant_id, 'reports') then
    raise exception 'ليس لديك صلاحية قراءة هذه الوردية';
  end if;

  with scope as (
    select o.*
    from public.orders o
    where o.cash_session_id = v_session.id
      and o.tenant_id = v_session.tenant_id
      and o.deleted_at is null
  ),
  -- Every bill collected in this shift, including one that was later refunded:
  -- the report shows the money that came in and the money that went back on
  -- separate lines, so the cash row and the refund row always add up to the
  -- expected drawer instead of one hiding inside the other.
  paid as (
    select *
    from scope
    where (payment_status in ('paid', 'refunded') or (status = 'completed' and payment_status is null))
      and status not in ('cancelled', 'voided')
  ),
  methods as (
    select p.method, count(distinct p.order_id) as orders_count, coalesce(sum(p.amount), 0) as total
    from public.order_payments p
    join paid o on o.id = p.order_id
    where p.tenant_id = v_session.tenant_id
      and p.cash_session_id = v_session.id
    group by p.method
  ),
  drawer as (
    select
      coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash_in,
      coalesce(sum(p.amount) filter (where p.method <> 'cash'), 0) as outside
    from public.order_payments p
    join paid o on o.id = p.order_id
    where p.tenant_id = v_session.tenant_id
      and p.cash_session_id = v_session.id
  ),
  refunds as (
    select count(*) as refund_count,
           coalesce(sum(r.amount), 0) as refund_total,
           coalesce(sum(r.amount) filter (where r.method = 'cash'), 0) as cash_back
    from public.order_refunds r
    where r.cash_session_id = v_session.id
      and r.tenant_id = v_session.tenant_id
  ),
  movements as (
    select
      coalesce(sum(cm.amount) filter (where cm.movement_type = 'withdrawal'), 0) as withdrawals,
      coalesce(sum(cm.amount) filter (where cm.movement_type = 'deposit'), 0) as deposits
    from public.cash_movements cm
    where cm.cash_session_id = v_session.id
      and cm.tenant_id = v_session.tenant_id
  ),
  splits as (
    select count(*) as bill_count, coalesce(sum(total), 0) as total
    from paid
    where payment_method = 'split'
  ),
  late as (
    select count(*) as order_count, coalesce(sum(total), 0) as total
    from paid
    where offline_captured_at is not null
      and offline_captured_at < v_session.opened_at
  ),
  unpaid as (
    select count(*) as order_count, coalesce(sum(total), 0) as total
    from scope
    where payment_status is distinct from 'paid'
      and payment_status is distinct from 'refunded'
      and status not in ('cancelled', 'voided')
      and coalesce(online_order_status, '') <> 'cancelled'
  )
  select jsonb_build_object(
    'session', jsonb_build_object(
      'id', v_session.id,
      'branch_id', v_session.branch_id,
      'status', v_session.status,
      'opened_at', v_session.opened_at,
      'closed_at', v_session.closed_at,
      'opening_balance', v_session.opening_balance,
      'expected_balance', v_session.expected_balance,
      'closing_balance', v_session.closing_balance
    ),
    'orders_count', (select count(*) from paid),
    'sales', (select coalesce(sum(total), 0) from paid),
    'discount', (select coalesce(sum(discount), 0) from paid),
    'tax', (select coalesce(sum(tax), 0) from paid),
    'methods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'method', m.method,
        'orders_count', m.orders_count,
        'total', m.total
      ) order by m.total desc)
      from methods m
    ), '[]'::jsonb),
    'drawer', jsonb_build_object(
      'cash_in', (select cash_in from drawer),
      'outside', (select outside from drawer),
      'withdrawals', (select withdrawals from movements),
      'deposits', (select deposits from movements),
      'cash_refunded', (select cash_back from refunds)
    ),
    'refunds', jsonb_build_object(
      'count', (select refund_count from refunds),
      'total', (select refund_total from refunds)
    ),
    'split_bills', jsonb_build_object(
      'count', (select bill_count from splits),
      'total', (select total from splits)
    ),
    'late_orders', jsonb_build_object(
      'count', (select order_count from late),
      'total', (select total from late)
    ),
    'unpaid', jsonb_build_object(
      'count', (select order_count from unpaid),
      'total', (select total from unpaid)
    )
  )
  into v_result;

  return v_result;
end;
$function$;

revoke all on function public.shift_summary(uuid) from public, anon;
grant execute on function public.shift_summary(uuid) to authenticated, service_role;

-- 7. The method a refund went back by ---------------------------------------
-- The refund call itself is left exactly as it is: the till stamps the method on
-- the refund it just created, so a database that has not received this migration
-- keeps refunding as before.

create or replace function public.set_refund_method(_refund uuid, _method text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_refund public.order_refunds%rowtype;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;
  if coalesce(_method, '') not in ('cash', 'instapay', 'card', 'wallet', 'bank_transfer', 'other') then
    raise exception 'طريقة الدفع غير صحيحة';
  end if;

  select * into v_refund
  from public.order_refunds r
  where r.id = _refund
  for update;

  if not found then
    raise exception 'المرتجع غير موجود';
  end if;

  perform public.require_action(v_refund.tenant_id, 'refund_order_items');

  update public.order_refunds
  set method = _method
  where id = _refund
    and method is null;

  -- Touch the open session so the expected cash picks the return up at once.
  update public.cash_sessions
  set expected_balance = expected_balance
  where id = v_refund.cash_session_id
    and status = 'open';
end;
$function$;

revoke all on function public.set_refund_method(uuid, text) from public, anon;
grant execute on function public.set_refund_method(uuid, text) to authenticated, service_role;

-- 8. An offline sale that arrives after its shift closed ---------------------

create or replace function public.mark_order_offline_origin(
  _order uuid,
  _captured_at timestamptz,
  _device text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;
  if _captured_at is null then
    return;
  end if;

  select * into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if v_order.created_by is distinct from v_uid
     and not public.platform_admin_has_operational_support_session(v_order.tenant_id) then
    raise exception 'ليس لديك صلاحية تعديل هذا الطلب';
  end if;

  update public.orders
  set offline_captured_at = coalesce(offline_captured_at, _captured_at),
      offline_device = coalesce(offline_device, nullif(btrim(coalesce(_device, '')), ''))
  where id = _order;
end;
$function$;

revoke all on function public.mark_order_offline_origin(uuid, timestamptz, text) from public, anon;
grant execute on function public.mark_order_offline_origin(uuid, timestamptz, text) to authenticated, service_role;

-- 9. The shift message to Telegram ------------------------------------------
-- Same message, with the methods the shift actually took instead of three fixed
-- buckets, so a cafe that takes InstaPay sees it.

create or replace function public.enqueue_shift_report()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_settings record;
  v_orders int;
  v_sales numeric;
  v_cash numeric;
  v_card numeric;
  v_wallet numeric;
  v_methods jsonb;
  v_late int;
begin
  if new.status <> 'closed' or coalesce(old.status, '') = 'closed' then
    return new;
  end if;

  select s.telegram_chat_id, s.enabled, s.channel
    into v_settings
  from public.tenant_report_settings s
  where s.tenant_id = new.tenant_id;

  if v_settings.telegram_chat_id is null
     or not coalesce(v_settings.enabled, false)
     or coalesce(v_settings.channel, '') not in ('telegram', 'both') then
    return new;
  end if;

  select count(*),
         coalesce(sum(o.total), 0),
         coalesce(sum(case when o.payment_method = 'cash' then o.total else 0 end), 0),
         coalesce(sum(case when o.payment_method = 'card' then o.total else 0 end), 0),
         coalesce(sum(case when o.payment_method = 'wallet' then o.total else 0 end), 0),
         coalesce(sum(case when o.offline_captured_at is not null
                            and o.offline_captured_at < new.opened_at then 1 else 0 end), 0)
    into v_orders, v_sales, v_cash, v_card, v_wallet, v_late
  from public.orders o
  where o.cash_session_id = new.id
    and o.deleted_at is null
    and o.payment_status = 'paid'
    and o.status not in ('cancelled', 'voided');

  select coalesce(jsonb_agg(jsonb_build_object(
           'method', m.method,
           'total', m.total
         ) order by m.total desc), '[]'::jsonb)
    into v_methods
  from (
    select p.method, sum(p.amount) as total
    from public.order_payments p
    join public.orders o on o.id = p.order_id
    where p.cash_session_id = new.id
      and p.tenant_id = new.tenant_id
      and o.deleted_at is null
      and o.payment_status = 'paid'
      and o.status not in ('cancelled', 'voided')
    group by p.method
  ) m;

  insert into public.telegram_outbox (tenant_id, kind, payload)
  values (new.tenant_id, 'shift', jsonb_build_object(
    'session_id', new.id,
    'branch_id', new.branch_id,
    'opened_at', new.opened_at,
    'closed_at', coalesce(new.closed_at, now()),
    'opening_balance', new.opening_balance,
    'expected_balance', new.expected_balance,
    'closing_balance', new.closing_balance,
    'orders_count', v_orders,
    'sales', v_sales,
    'cash_sales', v_cash,
    'card_sales', v_card,
    'wallet_sales', v_wallet,
    'methods', v_methods,
    'late_orders', v_late
  ));

  return new;
end;
$function$;

commit;

begin;

-- 10. Keeping the drawer current --------------------------------------------
-- The expected cash now reads order_payments, and a part is written after the
-- bill is marked paid, so the bill's own trigger can run before the part exists.
-- The part itself therefore has to move the drawer: same recompute, fired from
-- the table the number now comes from.

create or replace function public.refresh_cash_expected_from_parts()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_session uuid;
begin
  v_session := coalesce(
    case when tg_op = 'DELETE' then old.cash_session_id else new.cash_session_id end,
    case when tg_op = 'DELETE' then new.cash_session_id else old.cash_session_id end
  );

  if v_session is not null then
    update public.cash_sessions
    set expected_balance = expected_balance
    where id = v_session
      and status = 'open';
  end if;

  return null;
end;
$function$;

revoke all on function public.refresh_cash_expected_from_parts() from public, anon, authenticated;

drop trigger if exists order_payments_refresh_expected on public.order_payments;
create trigger order_payments_refresh_expected
  after insert or update or delete on public.order_payments
  for each row execute function public.refresh_cash_expected_from_parts();

drop trigger if exists order_refunds_refresh_expected on public.order_refunds;
create trigger order_refunds_refresh_expected
  after insert or update or delete on public.order_refunds
  for each row execute function public.refresh_cash_expected_from_parts();

commit;
