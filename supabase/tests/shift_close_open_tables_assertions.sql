-- Behaviour assertions for closing a shift with open tables.
--
-- Covers: the close refuses and returns the list, a stale table from an earlier
-- shift is listed and can be carried, carrying re-stamps the order onto the shift
-- that will collect the money, settling stamps and pays, voiding cancels with a
-- reason, and only then does the close go through.
--
-- Run against supabase/tests/fixtures/pos_multi_ticket_schema.sql with
-- 20261210160000_shift_close_open_tables.sql applied. Everything rolls back.

begin;

do $stubs$
begin
  if to_regprocedure('public.can_perform_action(uuid, text)') is null then
    create function public.can_perform_action(_tenant uuid, _action text)
    returns boolean language sql stable as $s$ select true $s$;
  end if;
  -- The fixture predates the shift-close columns the production table already has.
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'cash_sessions' and column_name = 'notes') then
    alter table public.cash_sessions
      add column notes text,
      add column opening_balance numeric default 0,
      add column closing_balance numeric,
      add column expected_balance numeric,
      add column closed_at timestamptz,
      add column closed_by uuid,
      add column opened_by uuid;
  end if;
end;
$stubs$;

do $test$
declare
  v_uid uuid := '00000000-0000-0000-0000-000000000001';
  v_tenant uuid := gen_random_uuid();
  v_branch uuid := gen_random_uuid();
  v_s1 uuid := gen_random_uuid();
  v_s2 uuid := gen_random_uuid();
  v_first uuid := gen_random_uuid();
  v_second uuid := gen_random_uuid();
  v_stale uuid := gen_random_uuid();
  v_count integer;
  v_previous integer;
  v_key text;
  v_session uuid;
  v_status text;
  v_detail text;
  v_msg text;
  v_failed boolean;
  v_label text;
begin
  perform set_config('request.jwt.claim.sub', v_uid::text, true);

  insert into public.tenants (id, name) values (v_tenant, 'Shift close cafe');
  insert into public.branches (id, tenant_id, name, is_active)
  values (v_branch, v_tenant, 'Main', true);
  insert into public.memberships (tenant_id, user_id, branch_id, role, is_active)
  values (v_tenant, v_uid, v_branch, 'owner', true);
  insert into public.cash_sessions (id, tenant_id, branch_id, status)
  values (v_s1, v_tenant, v_branch, 'open');

  -- 1. Labels normalise: the Arabic-Indic and Latin spellings are one table.
  if public.normalize_table_label('٦') <> '6' then
    raise exception 'normalize_table_label did not fold ٦ to 6';
  end if;
  if public.normalize_table_label('  T.1 ') <> 't.1' then
    raise exception 'normalize_table_label did not trim and lower';
  end if;
  if public.normalize_table_label('') is not null then
    raise exception 'an empty label must normalise to null';
  end if;

  insert into public.orders (id, tenant_id, branch_id, cash_session_id, order_type, status, payment_status, total, table_label, order_number)
  values
    (v_first,  v_tenant, v_branch, v_s1, 'dine_in', 'pending', 'unpaid', 120, '1', 1),
    (v_second, v_tenant, v_branch, v_s1, 'dine_in', 'pending', 'unpaid', 140, '٦', 2);

  -- 2. The shift sees both tables, grouped under one normalised key.
  select count(*) into v_count from public.open_shift_tables(v_s1);
  if v_count <> 2 then
    raise exception 'expected 2 open tables, got %', v_count;
  end if;
  select table_key into v_key from public.open_shift_tables(v_s1) where order_id = v_second;
  if v_key <> '6' then
    raise exception 'the Arabic ٦ table was keyed as %, expected 6', v_key;
  end if;

  -- 3. Closing refuses and carries the list in the error detail.
  v_failed := false;
  begin
    perform public.close_cash_session(v_s1, 100, null);
  exception when others then
    v_failed := true;
    get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
    if position('طاولة' in v_msg) = 0 then
      raise exception 'the refusal did not name the tables: %', v_msg;
    end if;
    if (v_detail::jsonb ->> 'count')::integer <> 2 then
      raise exception 'the refusal detail did not count both tables: %', v_detail;
    end if;
    if jsonb_array_length(v_detail::jsonb -> 'tables') <> 2 then
      raise exception 'the refusal detail did not list both tables: %', v_detail;
    end if;
  end;
  if not v_failed then
    raise exception 'closing a shift with two open tables must fail';
  end if;

  select status into v_status from public.cash_sessions where id = v_s1;
  if v_status <> 'open' then
    raise exception 'the refused close changed the session status to %', v_status;
  end if;

  -- 4. Void one table: it is cancelled, with the reason kept, and no money moves.
  perform public.void_open_table(v_first, 'العميل مشي');
  select status into v_status from public.orders where id = v_first;
  if v_status <> 'cancelled' then
    raise exception 'a voided table must be cancelled, got %', v_status;
  end if;
  if not exists (
    select 1 from public.order_events
    where order_id = v_first and event_type = 'order_voided_from_shift_close'
      and details ->> 'reason' = 'العميل مشي'
  ) then
    raise exception 'the void did not record its reason';
  end if;

  -- 5. Settle the other: it is paid on this shift.
  perform public.settle_open_table(v_second, 'cash');
  select status, payment_status, cash_session_id into v_status, v_label, v_session
  from public.orders where id = v_second;
  if v_label <> 'paid' then
    raise exception 'a settled table must be paid, got %', v_label;
  end if;
  if v_session <> v_s1 then
    raise exception 'a settled table must stay on the shift that collected it';
  end if;

  -- 6. With nothing open the close goes through.
  perform public.close_cash_session(v_s1, 260, null);
  select status into v_status from public.cash_sessions where id = v_s1;
  if v_status <> 'closed' then
    raise exception 'the close did not happen, session is %', v_status;
  end if;

  -- 7. A table left behind on the closed shift is still listed, and flagged.
  insert into public.orders (id, tenant_id, branch_id, cash_session_id, order_type, status, payment_status, total, table_label, order_number)
  values (v_stale, v_tenant, v_branch, v_s1, 'dine_in', 'pending', 'unpaid', 60, 'T.1', 3);

  insert into public.cash_sessions (id, tenant_id, branch_id, status)
  values (v_s2, v_tenant, v_branch, 'open');

  select count(*), count(*) filter (where from_previous_shift) into v_count, v_previous
  from public.open_shift_tables(v_s2);
  if v_count <> 1 or v_previous <> 1 then
    raise exception 'the stale table must be listed as coming from an earlier shift (count %, previous %)', v_count, v_previous;
  end if;

  -- 8. The new shift cannot close over it either.
  v_failed := false;
  begin
    perform public.close_cash_session(v_s2, 0, null);
  exception when others then v_failed := true;
  end;
  if not v_failed then
    raise exception 'a stale table must block the next close too';
  end if;

  -- 9. Carrying re-stamps the order onto the shift that will collect the money.
  perform public.carry_open_table(v_stale, v_s2);
  select cash_session_id into v_session from public.orders where id = v_stale;
  if v_session <> v_s2 then
    raise exception 'carry did not re-stamp the order: %', v_session;
  end if;
  select count(*) into v_count from public.open_shift_tables(v_s2) where from_previous_shift;
  if v_count <> 0 then
    raise exception 'a carried table must no longer read as coming from an earlier shift';
  end if;
  if not exists (
    select 1 from public.order_events
    where order_id = v_stale and event_type = 'order_carried_over'
      and details ->> 'from_session' = v_s1::text
      and details ->> 'to_session' = v_s2::text
  ) then
    raise exception 'the carry did not record where the table came from and went to';
  end if;

  -- 10. Settling the carried table stamps and pays it on the new shift.
  perform public.settle_open_table(v_stale, 'cash');
  select payment_status, cash_session_id into v_label, v_session from public.orders where id = v_stale;
  if v_label <> 'paid' or v_session <> v_s2 then
    raise exception 'settling a carried table did not land it on the new shift (% / %)', v_label, v_session;
  end if;

  -- 11. Now the new shift closes.
  perform public.close_cash_session(v_s2, 60, null);
  select status into v_status from public.cash_sessions where id = v_s2;
  if v_status <> 'closed' then
    raise exception 'the second close did not happen';
  end if;

  -- 12. Carrying with no target session detaches the table instead of guessing.
  insert into public.cash_sessions (id, tenant_id, branch_id, status)
  values (gen_random_uuid(), v_tenant, v_branch, 'open');
  update public.orders set status = 'pending', payment_status = 'unpaid', cash_session_id = null where id = v_stale;
  perform public.carry_open_table(v_stale, null);
  select cash_session_id into v_session from public.orders where id = v_stale;
  if v_session is not null then
    raise exception 'carrying with no target must leave the order detached, got %', v_session;
  end if;
end;
$test$;

rollback;
