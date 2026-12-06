-- MANUAL ROLLBACK for the five CAFE OS pilot-stabilization migrations.
-- Target project: xswzbuddfoawsabbhbqu (Coffe os).
-- This file is intentionally outside supabase/migrations and is NEVER auto-applied.
-- Review the current function definitions and take a database backup before execution.
-- Run as a database owner. This rollback restores the pre-stabilization reporting,
-- till, InstaPay, employee-update RPC, and barista module behavior.

begin;

do $rollback$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  -- 1) Restore period_kpis and detailed_profit_report to completed-only reporting.
  v_def := pg_get_functiondef('public.period_kpis(uuid,uuid,date,date)'::regprocedure);
  v_new := 'AND (o.payment_status = ''paid'' OR (o.status = ''completed'' AND o.payment_status IS NULL)) AND o.status NOT IN (''cancelled'', ''refunded'')';
  if position(v_new in v_def) = 0 then
    raise exception 'Rollback stopped: period_kpis no longer matches the stabilization definition';
  end if;
  v_def := replace(v_def, v_new, 'AND o.status = ''completed''');
  execute v_def;

  v_def := pg_get_functiondef('public.detailed_profit_report(uuid,uuid,date,date,uuid)'::regprocedure);
  v_new := 'where (payment_status = ''paid'' OR (status = ''completed'' AND payment_status IS NULL)) AND status NOT IN (''cancelled'', ''refunded'')';
  if position(v_new in v_def) = 0 then
    raise exception 'Rollback stopped: detailed_profit_report no longer matches the stabilization definition';
  end if;
  v_def := replace(v_def, v_new, 'where status = ''completed''');
  execute v_def;

  -- 2) Restore dashboard_overview to completed-only reporting.
  v_def := pg_get_functiondef('public.dashboard_overview(uuid,uuid,date,date)'::regprocedure);
  v_new := 'and (o.payment_status = ''paid'' or (o.status = ''completed'' and o.payment_status is null)) and o.status not in (''cancelled'', ''refunded'')';
  if position(v_new in v_def) = 0 then
    raise exception 'Rollback stopped: dashboard_overview no longer matches the stabilization definition';
  end if;
  v_def := replace(v_def, v_new, 'and o.status = ''completed''');
  execute v_def;

  -- 3) Restore cash_session_guard to the pre-stabilization cash calculation.
  v_def := pg_get_functiondef('public.cash_session_guard()'::regprocedure);
  v_old := 'AND (o.payment_status = ''paid'' OR (o.status = ''completed'' AND o.payment_status IS NULL))
          AND o.status NOT IN (''cancelled'', ''refunded'')
          AND o.payment_method = ''cash''';
  v_new := 'AND o.status = ''completed''
          AND o.payment_method = ''cash''';
  if position(v_old in v_def) = 0 then
    raise exception 'Rollback stopped: cash sales predicate no longer matches the stabilization definition';
  end if;
  v_def := replace(v_def, v_old, v_new);

  v_old := '    - COALESCE((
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
  v_new := '    + COALESCE((
        SELECT sum(cm.amount)
        FROM public.cash_movements cm
        WHERE cm.cash_session_id = OLD.id
          AND cm.tenant_id = OLD.tenant_id
          AND cm.branch_id = OLD.branch_id
          AND cm.movement_type = ''deposit''
      ), 0)';
  if position(v_old in v_def) = 0 then
    raise exception 'Rollback stopped: cash refund block no longer matches the stabilization definition';
  end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;

  -- 4) Revert barista POS entitlement to the previous explicit-module-only rule.
  v_def := pg_get_functiondef('public.has_module(uuid,text)'::regprocedure);
  v_old := 'm.role = ''owner''
        OR (m.role = ''barista'' AND _module = ''pos'')
        OR _module = ANY (coalesce(m.modules, public.role_default_modules(m.role)))';
  v_new := 'm.role = ''owner''
        OR _module = ANY (coalesce(m.modules, public.role_default_modules(m.role)))';
  if position(v_old in v_def) = 0 then
    raise exception 'Rollback stopped: has_module no longer matches the stabilization definition';
  end if;
  execute replace(v_def, v_old, v_new);
end
$rollback$;

-- 5) Remove the atomic employee-update RPC introduced by this release.
drop function if exists public.owner_update_employee_membership(uuid,uuid,text,uuid,text[],boolean,uuid,text);

-- 6) Restore the original expense payment methods (without InstaPay).
alter table public.expenses drop constraint if exists expenses_payment_method_check;
alter table public.expenses
  add constraint expenses_payment_method_check
  check (
    payment_method is null
    or payment_method = any (array['cash','card','wallet','bank_transfer','other']::text[])
  );

-- Recompute open session expected balances using the restored trigger definition.
update public.cash_sessions
set expected_balance = expected_balance
where status = 'open';

commit;

-- No order-status data migration is required: orders.status and the barista status
-- columns are TEXT in this database, not PostgreSQL enums. The removed label was
-- presentation copy; stored workflow values remain sent/accepted.
