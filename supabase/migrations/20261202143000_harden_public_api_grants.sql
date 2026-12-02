begin;

-- Anonymous QR access is implemented only through the two narrowly scoped
-- SECURITY DEFINER RPCs below. The anon role must not have direct table or
-- sequence privileges in the public schema.
revoke all privileges on all tables in schema public from anon;
revoke all privileges on all sequences in schema public from anon;

-- Remove legacy/default direct grants from future objects created by the
-- migration owners. New public API access must be granted explicitly.
alter default privileges for role postgres in schema public
  revoke all privileges on tables from anon;
alter default privileges for role postgres in schema public
  revoke all privileges on sequences from anon;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon;

-- Supabase may create objects as supabase_admin as well as postgres.
do $defaults$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    execute 'alter default privileges for role supabase_admin in schema public revoke all privileges on tables from anon';
    execute 'alter default privileges for role supabase_admin in schema public revoke all privileges on sequences from anon';
    execute 'alter default privileges for role supabase_admin in schema public revoke execute on functions from anon';
  end if;
end
$defaults$;

-- These helpers are used internally by triggers/policies/RPCs. They are not
-- public endpoints; keep authenticated access for internal invoker contexts,
-- but remove the default PUBLIC/anon exposure.
revoke execute on function public.base_unit_for(public.unit_dimension)
  from public, anon;
grant execute on function public.base_unit_for(public.unit_dimension)
  to authenticated;

revoke execute on function public.role_default_modules(public.tenant_role)
  from public, anon;
grant execute on function public.role_default_modules(public.tenant_role)
  to authenticated;

revoke execute on function public.unit_dim(text)
  from public, anon;
grant execute on function public.unit_dim(text)
  to authenticated;

-- Trigger-only function: callers should not be able to invoke it as an RPC.
revoke execute on function public.set_updated_at()
  from public, anon, authenticated;

-- create_sale is a legacy instant-payment path. The current POS workflow uses
-- create_draft_order -> barista acceptance/preparation -> pay_order. No app
-- call site uses create_sale, so disable direct RPC execution.
revoke execute on function public.create_sale(
  uuid, uuid, jsonb, text, text, numeric, text
) from public, anon, authenticated;

-- Keep the only anonymous public-menu entry points explicit and narrow.
revoke execute on function public.get_public_menu(uuid) from public;
grant execute on function public.get_public_menu(uuid) to anon, authenticated;

revoke execute on function public.submit_public_menu_order(uuid, jsonb, text)
  from public;
grant execute on function public.submit_public_menu_order(uuid, jsonb, text)
  to anon, authenticated;

commit;
