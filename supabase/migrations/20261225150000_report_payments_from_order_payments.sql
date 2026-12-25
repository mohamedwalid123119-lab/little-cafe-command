-- Profit report: collect the payment breakdown from order_payments, not from the
-- bill's single payment_method column.
--
-- A bill paid by more than one method carries payment_method = 'split' and its
-- money in order_payments. Grouping the bill column gave the profit report a
-- "split" row with the whole amount, so its cash figure disagreed with the
-- drawer and with the shift close sheet (shift_summary), which already reads
-- order_payments. Both now answer the same question the same way.
--
CREATE OR REPLACE FUNCTION public.detailed_profit_report(_tenant uuid, _branch uuid, _from date, _to date, _cash_session uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if not public.has_module(_tenant, 'reports') then
    raise exception 'ليس لديك صلاحية عرض التقارير';
  end if;

  if _from is null or _to is null or _from > _to then
    raise exception 'فترة التقرير غير صحيحة';
  end if;

  if _to - _from > 366 then
    raise exception 'أقصى مدة للتقرير سنة واحدة';
  end if;

  select t.timezone into v_tz
  from public.tenants t
  where t.id = _tenant;

  if v_tz is null then
    raise exception 'المنشأة غير موجودة';
  end if;

  if _cash_session is not null and not exists (
    select 1
    from public.cash_sessions cs
    where cs.id = _cash_session
      and cs.tenant_id = _tenant
      and (_branch is null or cs.branch_id = _branch)
  ) then
    raise exception 'الوردية غير موجودة أو لا تتبع هذا الفرع';
  end if;

  v_from := _from::timestamp at time zone v_tz;
  v_to := (_to + 1)::timestamp at time zone v_tz;

  with report_orders as (
    select o.*
    from public.orders o
    where o.tenant_id = _tenant
      and (_branch is null or o.branch_id = _branch)
      and o.created_at >= v_from
      and o.created_at < v_to
      and (_cash_session is null or o.cash_session_id = _cash_session)
  ),

  completed_orders as (
    select r.* from report_orders r join public.v_sale_orders s on s.id = r.id
  ),

  uncosted_items as (
    select count(*) as item_count
    from public.order_items oi
    join completed_orders o on o.id = oi.order_id
    where oi.unit_cost is null
  ),

  uncovered_orders as (
    select count(distinct o.id) as order_count
    from completed_orders o
    join public.order_items oi on oi.order_id = o.id
    join public.product_variants v on v.id = oi.variant_id
    where v.recipe_id is not null
      and not exists (
        select 1
        from public.inventory_movements m
        where m.reference_id = o.id
          and m.tenant_id = _tenant
          and m.movement_type = 'sale'
          and (_branch is null or m.branch_id = _branch)
      )
  ),

  sales_summary as (
    select
      count(*) as orders_count,
      coalesce(sum(subtotal), 0) as subtotal,
      coalesce(sum(discount), 0) as discounts,
      coalesce(sum(tax), 0) as taxes,
      coalesce(sum(total), 0) as total_sales,
      coalesce(sum(total - tax), 0) as net_sales
    from completed_orders
  ),

  fifo_movements as (
    select
      m.id,
      m.reference_id as order_id,
      abs(m.quantity) as required_quantity,
      coalesce(sum(a.quantity), 0) as allocated_quantity,
      coalesce(sum(a.quantity * a.unit_cost), 0) as fifo_cost
    from public.inventory_movements m
    left join public.inventory_cost_allocations a
      on a.movement_id = m.id
    join completed_orders o
      on o.id = m.reference_id
    where m.tenant_id = _tenant
      and m.movement_type = 'sale'
      and (_branch is null or m.branch_id = _branch)
    group by m.id, m.reference_id, m.quantity
  ),

  fifo_summary as (
    select
      coalesce(sum(fifo_cost), 0) as fifo_cogs,
      count(*) filter (
        where allocated_quantity <> required_quantity
      ) as incomplete_movements
    from fifo_movements
  ),

  waste_summary as (
    select
      coalesce(sum(abs(m.quantity) * m.unit_cost), 0) as estimated_waste_cost,
      count(*) as waste_movements
    from public.inventory_movements m
    where m.tenant_id = _tenant
      and (_branch is null or m.branch_id = _branch)
      and m.movement_type = 'waste'
      and m.created_at >= v_from
      and m.created_at < v_to
  ),

  expense_summary as (
    select
      coalesce(sum(e.amount), 0) as total_expenses,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'category', e.category,
            'description', e.description,
            'amount', e.amount,
            'date', e.spent_at,
            'payment_method', e.payment_method
          )
          order by e.spent_at desc, e.created_at desc
        ),
        '[]'::jsonb
      ) as expense_details
    from public.expenses e
    where e.tenant_id = _tenant
      and (_branch is null or e.branch_id = _branch)
      and e.spent_at between _from and _to
  ),

  product_summary as (
    select
      oi.product_name,
      sum(oi.quantity) as quantity_sold,
      sum(oi.line_total) as revenue,
      sum(oi.quantity * coalesce(oi.unit_cost, 0)) as estimated_cost,
      count(distinct oi.order_id) as orders_count,
      bool_and(oi.unit_cost is not null) as has_cost
    from public.order_items oi
    join completed_orders o on o.id = oi.order_id
    group by oi.product_name
  ),

  order_types as (
    select
      order_type,
      count(*) as orders_count,
      coalesce(sum(total), 0) as sales
    from completed_orders
    group by order_type
  ),

  -- Money per method, taken from the payments the till actually recorded, the
  -- same rows the shift close reads. Grouping the bill's single payment_method
  -- column put a split bill in one "split" bucket with its whole total, so the
  -- report showed 190 cash for a shift whose drawer held 240.
  payment_rows as (
    select
      op.method as payment_method,
      count(distinct op.order_id) as orders_count,
      coalesce(sum(op.amount), 0) as total
    from public.order_payments op
    join completed_orders o on o.id = op.order_id
    where op.tenant_id = _tenant
    group by op.method
  ),

  -- A bill saved before payment rows existed still has to appear somewhere.
  legacy_payment_rows as (
    select
      coalesce(o.payment_method, 'other') as payment_method,
      count(*) as orders_count,
      coalesce(sum(o.total), 0) as total
    from completed_orders o
    where not exists (
      select 1
      from public.order_payments op
      where op.order_id = o.id
        and op.tenant_id = _tenant
    )
    group by coalesce(o.payment_method, 'other')
  ),

  payment_types as (
    select
      p.payment_method,
      sum(p.orders_count)::int as orders_count,
      round(coalesce(sum(p.total), 0), 2) as total
    from (
      select payment_method, orders_count, total from payment_rows
      union all
      select payment_method, orders_count, total from legacy_payment_rows
    ) p
    group by p.payment_method
    order by 3 desc
  ),

  shift_details as (
    select
      count(*) as shifts_count,
      coalesce(sum(opening_balance), 0) as opening_balance,
      coalesce(sum(closing_balance), 0) as closing_balance,
      coalesce(sum(expected_balance), 0) as expected_balance
    from public.cash_sessions cs
    where cs.tenant_id = _tenant
      and (_branch is null or cs.branch_id = _branch)
      and (
        (_cash_session is not null and cs.id = _cash_session)
        or
        (_cash_session is null
          and cs.opened_at < v_to
          and coalesce(cs.closed_at, now()) >= v_from)
      )
  )

  select jsonb_build_object(
    'period', jsonb_build_object(
      'from', _from,
      'to', _to,
      'timezone', v_tz,
      'cash_session_id', _cash_session
    ),

    'sales', jsonb_build_object(
      'orders_count', s.orders_count,
      'subtotal', round(s.subtotal, 2),
      'discounts', round(s.discounts, 2),
      'taxes', round(s.taxes, 2),
      'total_sales', round(s.total_sales, 2),
      'net_sales', round(s.net_sales, 2)
    ),

    'costs', jsonb_build_object(
      'fifo_cogs', round(f.fifo_cogs, 2),
      'incomplete_fifo_movements', f.incomplete_movements,
      'fifo_complete', f.incomplete_movements = 0,
      'uncosted_items', u.item_count,
      'uncovered_orders', x.order_count,
      'cost_complete',
        (
          f.incomplete_movements = 0
          and u.item_count = 0
          and x.order_count = 0
        ),
      'waste_cost_estimate', round(w.estimated_waste_cost, 2),
      'waste_movements', w.waste_movements
    ),

    'profit', jsonb_build_object(
      'gross_profit',
        case
          when f.incomplete_movements = 0
            and u.item_count = 0
            and x.order_count = 0
          then round(s.net_sales - f.fifo_cogs, 2)
          else null
        end,
      'net_profit', round(s.net_sales - e.total_expenses, 2),
      'profit_status',
        case
          when f.incomplete_movements = 0
            and u.item_count = 0
            and x.order_count = 0
          then 'complete'
          else 'incomplete_costing'
        end
    ),

    'expenses', jsonb_build_object(
      'total', round(e.total_expenses, 2),
      'details', e.expense_details
    ),

    'products', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'name', p.product_name,
          'quantity_sold', p.quantity_sold,
          'orders_count', p.orders_count,
          'revenue', round(p.revenue, 2),
          'estimated_cost', round(p.estimated_cost, 2),
          'estimated_profit', round(p.revenue - p.estimated_cost, 2),
          'cost_status',
            case when p.has_cost then 'recipe_estimate'
            else 'uncosted' end
        )
        order by p.quantity_sold desc
      )
      from product_summary p
    ), '[]'::jsonb),

    'order_types', coalesce((
      select jsonb_agg(to_jsonb(x))
      from order_types x
    ), '[]'::jsonb),

    'payments', coalesce((
      select jsonb_agg(to_jsonb(x))
      from payment_types x
    ), '[]'::jsonb),

    'shifts', to_jsonb(sd)
  )
  into v_result
  from sales_summary s
  cross join fifo_summary f
  cross join uncosted_items u
  cross join uncovered_orders x
  cross join waste_summary w
  cross join expense_summary e
  cross join shift_details sd;

  return v_result;
end;
$function$

;
