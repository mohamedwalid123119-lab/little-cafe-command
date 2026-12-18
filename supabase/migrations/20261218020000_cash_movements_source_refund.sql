-- A refund is not an expense.
--
-- The expenses screen reads the till's cash withdrawals and lists them beside the
-- recorded expenses, because money that left the drawer for a wage or a purchase
-- is still spending. A refund that left the drawer the same way is not spending:
-- it is money the shop gave back, already subtracted from sales, and showing it
-- on the expenses screen makes the month read as if the shop spent it twice.
--
-- cash_movements gains a source: 'manual' for a withdrawal the till recorded for
-- its own reason, 'refund' for one that stands for money returned to a guest. The
-- drawer keeps subtracting every withdrawal either way, so expected_balance is
-- untouched. The expenses screen, its CSV and its totals read source = 'manual';
-- the shift report moves a refund withdrawal out of the withdrawal line and into
-- its cash-refund line, where the refunds recorded by refund_order_items already
-- appear, so the printed drawer still adds up.
--
-- Existing rows: every movement written before this migration is a manual one,
-- and the default says so. No row is rewritten here.

begin;

alter table public.cash_movements
  add column if not exists source text not null default 'manual';

alter table public.cash_movements
  drop constraint if exists cash_movements_source_check;

alter table public.cash_movements
  add constraint cash_movements_source_check
  check (source in ('manual', 'refund'));

comment on column public.cash_movements.source is
  'manual = a withdrawal the till recorded (wage, purchase, other). refund = money handed back to a guest; still subtracted from the drawer, never listed as an expense.';

create index if not exists cash_movements_refund_source_idx
  on public.cash_movements (cash_session_id)
  where source = 'refund';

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
           coalesce(sum(r.amount) filter (where coalesce(r.method, 'cash') = 'cash'), 0)
             + coalesce((
                 select sum(cm.amount)
                 from public.cash_movements cm
                 where cm.cash_session_id = v_session.id
                   and cm.tenant_id = v_session.tenant_id
                   and cm.movement_type = 'withdrawal'
                   and cm.source = 'refund'
               ), 0) as cash_back
    from public.order_refunds r
    where r.cash_session_id = v_session.id
      and r.tenant_id = v_session.tenant_id
  ),
  movements as (
    select
      coalesce(sum(cm.amount) filter (where cm.movement_type = 'withdrawal' and cm.source = 'manual'), 0) as withdrawals,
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
revoke all on function public.shift_summary(uuid) from public, anon;
grant execute on function public.shift_summary(uuid) to authenticated, service_role;

commit;
