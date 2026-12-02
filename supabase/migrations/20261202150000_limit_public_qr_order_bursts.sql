begin;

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
  -- The ordering RPC moves last_order_at forward after a successful order.
  -- Ignore administrative/test updates that move it backwards.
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
  from public, anon, authenticated;

drop trigger if exists trg_public_menu_token_rate_limit
  on public.public_menu_tokens;

create trigger trg_public_menu_token_rate_limit
before update of last_order_at
on public.public_menu_tokens
for each row
execute function private.enforce_public_menu_token_rate_limit();

commit;
