-- A cash expense and a cash refund come out of the drawer they left.
--
-- Why this migration exists: 20261208220000_cash_expense_in_shift taught the
-- shift drawer to subtract a cash expense recorded against the shift.
-- 20261210150000_multi_method_payments then replaced cash_session_guard with a
-- version that reads order_payments and dropped that term, so from that day a
-- cashier who paid a supplier from the till closed the shift short by exactly
-- the expense with nothing on the report explaining the gap. The expense form
-- still links a cash expense to the open shift (app.expenses.tsx), and the
-- trigger on public.expenses still asks for a recompute, but the recompute
-- ignored expenses.
--
-- The same pass makes a refund with no recorded method count as cash. The
-- method column arrived with the multi-method migration, so every refund taken
-- before it has none, and a cash refund that is not subtracted leaves the
-- drawer looking short by the money the guest took back. Cash is the only
-- reading that cannot accuse a cashier of a gap the shop caused itself.
--
-- The drawer's arithmetic stays: opening + cash parts - cash refunds
-- - cash expenses + deposits - withdrawals.

begin;

create or replace function public.cash_session_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_cash_in numeric;
  v_cash_back numeric;
  v_cash_expenses numeric;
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
    and coalesce(r.method, 'cash') = 'cash';

  -- Money that left the drawer for a supplier, a purchase or any other expense
  -- recorded against this shift. A reversal row carries a negative amount, so a
  -- plain sum nets it out.
  select coalesce(sum(e.amount), 0)
    into v_cash_expenses
  from public.expenses e
  where e.cash_session_id = old.id
    and e.tenant_id = old.tenant_id
    and e.branch_id = old.branch_id;

  new.expected_balance :=
    old.opening_balance
    + v_cash_in
    - v_cash_back
    - v_cash_expenses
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

-- The shift report reads the same rows, so it shows the expense line the drawer
-- subtracts instead of leaving the cashier to guess where the money went.
create or replace function public.shift_summary(_session uuid)
 returns jsonb
 language plpgsql
 stable security definer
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
           coalesce(sum(r.amount) filter (where coalesce(r.method, 'cash') = 'cash'), 0) as cash_back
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
  spent as (
    select coalesce(sum(e.amount), 0) as cash_expenses
    from public.expenses e
    where e.cash_session_id = v_session.id
      and e.tenant_id = v_session.tenant_id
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
    'service', (select coalesce(sum(service), 0) from paid),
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
      'cash_refunded', (select cash_back from refunds),
      'expenses', (select cash_expenses from spent)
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

-- Open shifts carry an expected balance computed by the old rule; touch each one
-- so the guard recomputes it with the expense and refund terms before the next
-- close reads it.
update public.cash_sessions
set expected_balance = expected_balance
where status = 'open';

commit;
