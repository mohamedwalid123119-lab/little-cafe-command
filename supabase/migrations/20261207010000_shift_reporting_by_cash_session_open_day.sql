-- Attribute paid-order revenue to the local calendar day on which its cash session opened.
-- Orders without a cash session retain their created_at attribution.
-- This changes reporting only; it does not rewrite orders, payments, inventory, or cash balances.

begin;

do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
  v_count integer;
begin
  -- 1) Dashboard daily series, hourly series, and all nested period KPIs.
  v_def := pg_get_functiondef(
    'public.dashboard_overview(uuid,uuid,date,date)'::regprocedure
  );

  -- Keep the sales-hour chart on the actual order time; only daily attribution follows shift opening.
  v_old := '           (o.created_at at time zone v_tz) as local_at,';
  v_new := '           (o.created_at at time zone v_tz) as local_at,
           (coalesce(cs.opened_at, o.created_at) at time zone v_tz)::date as reporting_day,';
  if position(v_old in v_def) = 0 then
    raise exception 'dashboard_overview: expected local_at expression not found; migration stopped';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '      left join (select local_at::date as d, count(*) as cnt, sum(total) as sales, sum(total - tax) as net, sum(cogs) as cogs
                 from ord group by 1) s on s.d = g.d::date';
  v_new := '      left join (select reporting_day as d, count(*) as cnt, sum(total) as sales, sum(total - tax) as net, sum(cogs) as cogs
                 from ord group by 1) s on s.d = g.d::date';
  if position(v_old in v_def) = 0 then
    raise exception 'dashboard_overview: expected daily aggregation not found; migration stopped';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '    from public.orders o
    where o.tenant_id = _tenant';
  v_new := '    from public.orders o
    left join public.cash_sessions cs
      on cs.id = o.cash_session_id
     and cs.tenant_id = o.tenant_id
     and cs.branch_id = o.branch_id
    where o.tenant_id = _tenant';
  if position(v_old in v_def) = 0 then
    raise exception 'dashboard_overview: expected orders source not found; migration stopped';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '      and o.created_at >= v_ts_from and o.created_at < v_ts_to';
  v_new := '      and coalesce(cs.opened_at, o.created_at) >= v_ts_from
      and coalesce(cs.opened_at, o.created_at) < v_ts_to';
  if position(v_old in v_def) = 0 then
    raise exception 'dashboard_overview: expected date range not found; migration stopped';
  end if;
  v_def := replace(v_def, v_old, v_new);

  execute v_def;

  -- 2) Period KPI cards, including the cancellation count's date scope.
  v_def := pg_get_functiondef(
    'public.period_kpis(uuid,uuid,date,date)'::regprocedure
  );

  v_old := '    FROM public.orders o
    CROSS JOIN tz
    WHERE o.tenant_id = _tenant';
  v_new := '    FROM public.orders o
    CROSS JOIN tz
    LEFT JOIN public.cash_sessions cs
      ON cs.id = o.cash_session_id
     AND cs.tenant_id = o.tenant_id
     AND cs.branch_id = o.branch_id
    WHERE o.tenant_id = _tenant';
  v_count := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_count <> 2 then
    raise exception 'period_kpis: expected 2 order sources, found %; migration stopped', v_count;
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := 'AND o.created_at >= (_from::timestamp AT TIME ZONE tz.z)';
  v_new := 'AND COALESCE(cs.opened_at, o.created_at) >= (_from::timestamp AT TIME ZONE tz.z)';
  v_count := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_count <> 2 then
    raise exception 'period_kpis: expected 2 lower date bounds, found %; migration stopped', v_count;
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := 'AND o.created_at < ((_to + 1)::timestamp AT TIME ZONE tz.z)';
  v_new := 'AND COALESCE(cs.opened_at, o.created_at) < ((_to + 1)::timestamp AT TIME ZONE tz.z)';
  v_count := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_count <> 2 then
    raise exception 'period_kpis: expected 2 upper date bounds, found %; migration stopped', v_count;
  end if;
  v_def := replace(v_def, v_old, v_new);

  execute v_def;

  -- 3) Detailed profit report, with optional cash-session filtering preserved.
  v_def := pg_get_functiondef(
    'public.detailed_profit_report(uuid,uuid,date,date,uuid)'::regprocedure
  );

  v_old := '    from public.orders o
    where o.tenant_id = _tenant
      and (_branch is null or o.branch_id = _branch)
      and o.created_at >= v_from';
  v_new := '    from public.orders o
    left join public.cash_sessions cs
      on cs.id = o.cash_session_id
     and cs.tenant_id = o.tenant_id
     and cs.branch_id = o.branch_id
    where o.tenant_id = _tenant
      and (_branch is null or o.branch_id = _branch)
      and coalesce(cs.opened_at, o.created_at) >= v_from';
  if position(v_old in v_def) = 0 then
    raise exception 'detailed_profit_report: expected report_orders source not found; migration stopped';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '      and o.created_at < v_to';
  v_new := '      and coalesce(cs.opened_at, o.created_at) < v_to';
  if position(v_old in v_def) = 0 then
    raise exception 'detailed_profit_report: expected upper date bound not found; migration stopped';
  end if;
  v_def := replace(v_def, v_old, v_new);

  execute v_def;
end
$migration$;

commit;
