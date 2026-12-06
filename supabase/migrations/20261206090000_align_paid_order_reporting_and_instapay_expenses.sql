-- Keep reporting aligned with the POS payment lifecycle and the expense UI.
do $migration$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.period_kpis(uuid,uuid,date,date)'::regprocedure);
  if position('AND o.status = ''completed''' in v_def) = 0 then
    raise exception 'Expected period_kpis status predicate was not found; migration stopped safely';
  end if;
  v_def := replace(
    v_def,
    'AND o.status = ''completed''',
    'AND (o.payment_status = ''paid'' OR (o.status = ''completed'' AND o.payment_status IS NULL)) AND o.status NOT IN (''cancelled'', ''refunded'')'
  );
  execute v_def;

  v_def := pg_get_functiondef('public.detailed_profit_report(uuid,uuid,date,date,uuid)'::regprocedure);
  if position('where status = ''completed''' in v_def) = 0 then
    raise exception 'Expected detailed_profit_report status predicate was not found; migration stopped safely';
  end if;
  v_def := replace(
    v_def,
    'where status = ''completed''',
    'where (payment_status = ''paid'' OR (status = ''completed'' AND payment_status IS NULL)) AND status NOT IN (''cancelled'', ''refunded'')'
  );
  execute v_def;

  alter table public.expenses drop constraint if exists expenses_payment_method_check;
  alter table public.expenses
    add constraint expenses_payment_method_check
    check (
      payment_method is null
      or payment_method = any (array['cash','card','wallet','instapay','bank_transfer','other']::text[])
    );
end
$migration$;
