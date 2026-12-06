-- Recalculate the open cash session from collected cash sales, refunds and movements.
do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.cash_session_guard()'::regprocedure);
  v_old := 'AND o.status = ''completed''
          AND o.payment_method = ''cash''';
  v_new := 'AND (o.payment_status = ''paid'' OR (o.status = ''completed'' AND o.payment_status IS NULL))
          AND o.status NOT IN (''cancelled'', ''refunded'')
          AND o.payment_method = ''cash''';
  if position(v_old in v_def) = 0 then
    raise exception 'Expected cash_session_guard cash sales predicate was not found; migration stopped safely';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '    + COALESCE((
        SELECT sum(cm.amount)
        FROM public.cash_movements cm
        WHERE cm.cash_session_id = OLD.id
          AND cm.tenant_id = OLD.tenant_id
          AND cm.branch_id = OLD.branch_id
          AND cm.movement_type = ''deposit''
      ), 0)';
  v_new := '    - COALESCE((
        SELECT sum(o.total)
        FROM public.orders o
        WHERE o.cash_session_id = OLD.id
          AND o.tenant_id = OLD.tenant_id
          AND o.branch_id = OLD.branch_id
          AND (o.payment_status = ''refunded'' OR o.status = ''refunded'')
          AND o.payment_method = ''cash''
          AND o.deleted_at IS NULL
      ), 0)
    + COALESCE((
        SELECT sum(cm.amount)
        FROM public.cash_movements cm
        WHERE cm.cash_session_id = OLD.id
          AND cm.tenant_id = OLD.tenant_id
          AND cm.branch_id = OLD.branch_id
          AND cm.movement_type = ''deposit''
      ), 0)';
  if position(v_old in v_def) = 0 then
    raise exception 'Expected cash_session_guard deposit block was not found; migration stopped safely';
  end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;

  update public.cash_sessions
  set expected_balance = expected_balance
  where status = 'open';
end
$migration$;
