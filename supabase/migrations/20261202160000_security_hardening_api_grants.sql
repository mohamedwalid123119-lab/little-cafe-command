begin;

-- The public Data API must not expose base tables, views, or sequences to
-- unauthenticated visitors. Public QR ordering is intentionally provided only
-- through the two narrowly-scoped SECURITY DEFINER RPCs below.
revoke all on all tables in schema public from public, anon;
revoke all on all sequences in schema public from public, anon;

-- Keep future objects created by this migration owner closed to the public
-- API role by default as well.
alter default privileges in schema public
  revoke all on tables from public, anon;
alter default privileges in schema public
  revoke all on sequences from public, anon;

-- Retire the legacy instant-sale RPC. The current POS uses draft creation,
-- barista acceptance, and the dedicated payment RPCs; this old endpoint could
-- create an already-paid order without that workflow.
revoke execute on function public.create_sale(
  uuid, uuid, jsonb, text, text, numeric, text
) from public, anon, authenticated;

-- Trigger-returning functions are implementation details, never RPCs.
-- PostgreSQL invokes them through their attached triggers without requiring
-- EXECUTE privileges from the API caller.
do $revoke_trigger_rpcs$
declare
  v_function regprocedure;
begin
  for v_function in
    select p.oid::regprocedure
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prorettype = 'pg_catalog.trigger'::regtype
  loop
    execute format(
      'revoke all on function %s from public, anon, authenticated, service_role',
      v_function
    );
  end loop;
end;
$revoke_trigger_rpcs$;

-- Enforce a per-QR-token cooldown even if another caller invokes the table
-- update path. The row lock in submit_public_menu_order serializes concurrent
-- requests for the same token; this trigger enforces the minimum interval.
create or replace function public.enforce_public_menu_token_cooldown()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if old.last_order_at is not null
     and new.last_order_at is not null
     and new.last_order_at < old.last_order_at + interval '10 seconds' then
    raise exception 'انتظر 10 ثوانٍ قبل إرسال طلب آخر من نفس رابط QR'
      using errcode = 'P0001';
  end if;

  return new;
end;
$function$;

revoke all on function public.enforce_public_menu_token_cooldown()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_public_menu_token_cooldown
  on public.public_menu_tokens;

create trigger trg_public_menu_token_cooldown
before update of last_order_at
on public.public_menu_tokens
for each row
execute function public.enforce_public_menu_token_cooldown();

commit;
