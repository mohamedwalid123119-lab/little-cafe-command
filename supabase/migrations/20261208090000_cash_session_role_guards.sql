-- Who may open and close a shift, enforced by row-level security on cash_sessions.
--
-- Neither action has a database function: the POS writes the table directly. The
-- only server-side place to refuse a role is therefore a restrictive policy, which
-- ANDs with whatever permissive policies already exist instead of adding another way in.
--
-- Role sets come from the seeded action_permissions rows, unchanged:
--   open_shift  owner, manager, cashier
--   close_shift owner, manager, cashier

begin;

drop policy if exists cash_sessions_open_roles on public.cash_sessions;
create policy cash_sessions_open_roles on public.cash_sessions
  as restrictive for insert to authenticated
  with check (public.can_perform_action(tenant_id, 'open_shift'));

drop policy if exists cash_sessions_close_roles on public.cash_sessions;
create policy cash_sessions_close_roles on public.cash_sessions
  as restrictive for update to authenticated
  using (public.can_perform_action(tenant_id, 'close_shift'))
  with check (public.can_perform_action(tenant_id, 'close_shift'));

commit;
