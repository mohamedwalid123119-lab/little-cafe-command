begin;

-- The previous API-hardening migration closes current objects. Also close
-- future objects created by both migration owners so anon cannot regain
-- direct table/sequence access or inherit EXECUTE on newly-created RPCs.
alter default privileges for role postgres in schema public
  revoke all privileges on tables from public, anon;
alter default privileges for role postgres in schema public
  revoke all privileges on sequences from public, anon;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon;

do $defaults$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    execute 'alter default privileges for role supabase_admin in schema public revoke all privileges on tables from public, anon';
    execute 'alter default privileges for role supabase_admin in schema public revoke all privileges on sequences from public, anon';
    execute 'alter default privileges for role supabase_admin in schema public revoke execute on functions from public, anon';
  end if;
end
$defaults$;

-- Utility functions used by triggers and authorization helpers are not public
-- API endpoints. Keep authenticated EXECUTE for invoker-context helper calls,
-- but remove anonymous and PUBLIC access.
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

-- Limit each QR token to ten successfully submitted orders per rolling minute.
-- The existing 10-second cooldown remains in place as a separate duplicate
-- protection. The row lock in submit_public_menu_order serializes each token.
alter table public.public_menu_tokens
  add column if not exists rate_limit_window_started_at timestamptz,
  add column if not exists rate_limit_order_count integer not null default 0;

alter table public.public_menu_tokens
  drop constraint if exists public_menu_tokens_rate_limit_order_count_check;

alter table public.public_menu_tokens
  add constraint public_menu_tokens_rate_limit_order_count_check
  check (rate_limit_order_count between 0 and 10);

create or replace function private.enforce_public_menu_token_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
begin
  if new.last_order_at is distinct from old.last_order_at
     and (old.last_order_at is null or new.last_order_at > old.last_order_at) then
    if old.rate_limit_window_started_at is null
       or old.rate_limit_window_started_at <= v_now - interval '1 minute' then
      new.rate_limit_window_started_at := v_now;
      new.rate_limit_order_count := 1;
    elsif old.rate_limit_order_count >= 10 then
      raise exception 'تم تجاوز الحد المسموح للطلبات من هذا الرابط. حاول بعد دقيقة';
    else
      new.rate_limit_window_started_at := old.rate_limit_window_started_at;
      new.rate_limit_order_count := old.rate_limit_order_count + 1;
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.enforce_public_menu_token_rate_limit()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_public_menu_token_rate_limit
  on public.public_menu_tokens;

create trigger trg_public_menu_token_rate_limit
before update of last_order_at
on public.public_menu_tokens
for each row
execute function private.enforce_public_menu_token_rate_limit();

commit;
