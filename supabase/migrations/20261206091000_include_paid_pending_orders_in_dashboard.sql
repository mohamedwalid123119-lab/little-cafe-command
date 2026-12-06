-- Include collected orders in dashboard trends while they are being prepared.
do $migration$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.dashboard_overview(uuid,uuid,date,date)'::regprocedure);
  if position('and o.status = ''completed''' in v_def) = 0 then
    raise exception 'Expected dashboard_overview status predicate was not found; migration stopped safely';
  end if;
  v_def := replace(
    v_def,
    'and o.status = ''completed''',
    'and (o.payment_status = ''paid'' or (o.status = ''completed'' and o.payment_status is null)) and o.status not in (''cancelled'', ''refunded'')'
  );
  execute v_def;
end
$migration$;
