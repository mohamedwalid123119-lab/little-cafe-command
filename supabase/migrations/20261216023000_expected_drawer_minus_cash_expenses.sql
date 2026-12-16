-- A cash expense recorded against a shift now comes out of the expected drawer.
--
-- The drawer expectation added the cash taken in and subtracted withdrawals and
-- refunds, but never the cash expenses saved against the shift, so a cashier who
-- counted the drawer correctly was shown a shortage exactly equal to the
-- expenses. The expenses table already linked those rows to the shift; the sum
-- simply was not in the formula.
--
-- Forward only: this replaces two function definitions and recomputes nothing.
-- Every shift already on record keeps the expected_balance it closed with - the
-- King's closed shifts included - and the new formula applies to the next update
-- of an open shift, which is every close from here on.

begin;

CREATE OR REPLACE FUNCTION public.cash_session_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  new.client_ref := old.client_ref;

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
      ), 0)
    -- A cash expense saved against this shift left the drawer as surely as a
    -- withdrawal did. Leaving it out made a cashier who counted correctly show a
    -- shortage equal to the expense.
    - coalesce((
        select sum(e.amount)
        from public.expenses e
        where e.cash_session_id = old.id
          and e.tenant_id = old.tenant_id
          and e.branch_id = old.branch_id
          and coalesce(e.payment_method, 'cash') = 'cash'
      ), 0);

  if new.status = 'closed' then
    if new.closing_balance is null or new.closing_balance < 0 then
      raise exception 'يجب إدخال رصيد إغلاق صحيح';
    end if;
    new.closed_by := auth.uid();
    -- A shift closed on a device keeps the time it closed; one closed online is
    -- stamped now, exactly as before.
    new.closed_at := coalesce(new.closed_at, now());
    if new.closed_at < old.opened_at then
      raise exception 'وقت إغلاق الوردية قبل وقت فتحها';
    end if;
  else
    new.closing_balance := null;
    new.closed_by := null;
    new.closed_at := null;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.shift_summary(_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      and coalesce(e.payment_method, 'cash') = 'cash'
  ),
  -- Every line of money that left the drawer during this shift: the withdrawals
  -- the till recorded with a reason (يومية, مصروف, سلفة) and the cash expenses
  -- saved in the expenses ledger against this shift. The close sheet and the
  -- owner's message print these lines, not just the total, so a wage paid at the
  -- till can be checked against the paper by name.
  outflow_lines as (
    select jsonb_agg(jsonb_build_object(
             'kind', l.kind,
             'amount', l.amount,
             'label', l.label,
             'at', l.at,
             'who', l.who
           ) order by l.at, l.kind) as lines
    from (
      select 'withdrawal'::text as kind,
             cm.amount,
             nullif(btrim(coalesce(cm.reason, '')), '') as label,
             cm.created_at as at,
             coalesce(nullif(btrim(pr.full_name), ''), nullif(btrim(pr.phone), '')) as who
      from public.cash_movements cm
      left join public.profiles pr on pr.id = cm.created_by
      where cm.cash_session_id = v_session.id
        and cm.tenant_id = v_session.tenant_id
        and cm.movement_type = 'withdrawal'
      union all
      select 'expense'::text,
             e.amount,
             coalesce(nullif(btrim(coalesce(e.description, '')), ''), nullif(btrim(e.category), '')),
             e.created_at,
             coalesce(nullif(btrim(pr.full_name), ''), nullif(btrim(pr.phone), ''))
      from public.expenses e
      left join public.profiles pr on pr.id = e.created_by
      where e.cash_session_id = v_session.id
        and e.tenant_id = v_session.tenant_id
        and coalesce(e.payment_method, 'cash') = 'cash'
    ) l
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
  ),
  -- One row per order's item count, so the staff totals never fan out.
  order_item_totals as (
    select oi.order_id, coalesce(sum(oi.quantity), 0) as items_count
    from public.order_items oi
    join paid o on o.id = oi.order_id
    where oi.tenant_id = v_session.tenant_id
    group by oi.order_id
  ),
  item_lines as (
    select
      coalesce(nullif(btrim(c.name), ''), 'بدون تصنيف') as category,
      oi.product_name as name,
      oi.unit_price as unit_price,
      coalesce(sum(oi.quantity), 0) as quantity,
      coalesce(sum(oi.line_total), 0) as total
    from public.order_items oi
    join paid o on o.id = oi.order_id
    left join public.products pr
      on pr.id = oi.product_id
     and pr.tenant_id = oi.tenant_id
    left join public.categories c
      on c.id = pr.category_id
     and c.tenant_id = pr.tenant_id
    where oi.tenant_id = v_session.tenant_id
    group by 1, 2, 3
  ),
  staff_lines as (
    select
      o.created_by as user_id,
      count(*) as orders_count,
      coalesce(sum(oi.items_count), 0) as items_count,
      coalesce(sum(o.total), 0) as sales
    from paid o
    left join order_item_totals oi on oi.order_id = o.id
    group by o.created_by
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
      'expenses', (select cash_expenses from spent),
      'lines', coalesce((select lines from outflow_lines), '[]'::jsonb)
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
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'category', i.category,
        'name', i.name,
        'quantity', i.quantity,
        'unit_price', i.unit_price,
        'total', i.total
      ) order by i.quantity desc, i.total desc, i.name)
      from item_lines i
    ), '[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id,
        'name', case
          when s.user_id is null then 'غير مسجّل'
          else coalesce(
            nullif(btrim(pr.full_name), ''),
            nullif(btrim(pr.phone), ''),
            (
              select case m.role
                       when 'owner' then 'المالك'
                       when 'manager' then 'المدير'
                       when 'cashier' then 'الكاشير'
                       when 'captain' then 'الكابتن'
                       when 'barista' then 'الباريستا'
                       when 'shisha' then 'صنايعي الشيشة'
                       when 'inventory_manager' then 'مسؤول المخزون'
                       else coalesce(m.role::text, 'مستخدم غير معروف')
                     end
              from public.memberships m
              where m.user_id = s.user_id
                and m.tenant_id = v_session.tenant_id
              order by m.created_at
              limit 1
            ),
            'مستخدم غير معروف'
          )
        end,
        'orders_count', s.orders_count,
        'items_count', s.items_count,
        'sales', s.sales
      ) order by s.items_count desc, s.sales desc, s.orders_count desc)
      from staff_lines s
      left join public.profiles pr on pr.id = s.user_id
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$function$;

commit;
