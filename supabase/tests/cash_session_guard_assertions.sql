-- Assertions for who may open and close a shift.
--
-- Neither action goes through a function, so the guard is a restrictive row-level
-- security policy on cash_sessions. This test turns RLS on inside a transaction,
-- adds a permissive policy so the only thing under test is the restrictive one,
-- then checks a captain is refused and a cashier is allowed. Everything rolls back.

begin;

do $setup$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated;
  end if;
end;
$setup$;

grant usage on schema public to authenticated;
grant select, insert, update on public.cash_sessions to authenticated;
grant execute on function public.can_perform_action(uuid, text) to authenticated;

alter table public.cash_sessions enable row level security;

drop policy if exists cash_sessions_test_permissive on public.cash_sessions;
create policy cash_sessions_test_permissive on public.cash_sessions
  for all to authenticated using (true) with check (true);

insert into public.tenants (id, name) values ('10000000-0000-0000-0000-0000000000f1', 'Shift guard cafe');
insert into public.branches (id, tenant_id, name, is_main) values ('20000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-0000000000f1', 'Main', true);
insert into public.memberships (tenant_id, user_id, branch_id, role) values
  ('10000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 'captain'),
  ('10000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-0000000000f2', '20000000-0000-0000-0000-0000000000f1', 'cashier');
insert into public.cash_sessions (id, tenant_id, branch_id, status)
values ('40000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 'open');

set local role authenticated;

do $assert$
declare
  v_rows integer;
begin
  -- A captain cannot open a shift.
  perform set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-0000000000f1', true);
  begin
    insert into public.cash_sessions (tenant_id, branch_id, status)
    values ('10000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 'open');
    raise exception 'a captain must not be able to open a shift';
  exception
    when insufficient_privilege then null;
    when others then
      if sqlstate not in ('42501') then
        if sqlerrm like '%row-level security%' then null; else raise; end if;
      end if;
  end;

  -- A captain cannot close a shift either.
  update public.cash_sessions set status = 'closed'
  where id = '40000000-0000-0000-0000-0000000000f1';
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then
    raise exception 'a captain must not be able to close a shift';
  end if;

  -- A cashier can close it.
  perform set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-0000000000f2', true);
  update public.cash_sessions set status = 'closed'
  where id = '40000000-0000-0000-0000-0000000000f1';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'a cashier must be able to close a shift, updated % rows', v_rows;
  end if;
end;
$assert$;

reset role;
rollback;
