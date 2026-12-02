begin;

-- Cover both foreign keys on public QR tokens without exposing the token table
-- directly through the Data API.
create index if not exists idx_public_menu_tokens_branch_tenant
  on public.public_menu_tokens (branch_id, tenant_id);

create index if not exists idx_public_menu_tokens_created_by
  on public.public_menu_tokens (created_by)
  where created_by is not null;

-- Keep support-session reads scoped to the current platform staff member while
-- allowing Postgres to evaluate auth identity/role checks as initplans.
drop policy if exists platform_staff_read_own_support_sessions
  on public.platform_support_sessions;

create policy platform_staff_read_own_support_sessions
on public.platform_support_sessions
for select
to authenticated
using (
  actor_id = (select auth.uid())
  and (
    (select public.has_role((select auth.uid()), 'platform_admin'::public.app_role))
    or
    (select public.has_role((select auth.uid()), 'platform_support'::public.app_role))
  )
);

commit;
