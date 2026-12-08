-- The Telegram report bot, without giving the Worker a service-role key.
--
-- The Worker holds one secret: the bot token. Everything else is public config.
-- The database stores only sha256 of the token, and two security-definer
-- functions refuse every call unless the token hashes to it. So the publishable
-- key that ships in the frontend cannot read a tenant's numbers or bind a chat.

begin;

create table if not exists public.telegram_report_token (
  id boolean primary key default true check (id),
  token_hash text not null,
  updated_at timestamptz not null default now()
);

alter table public.telegram_report_token enable row level security;
revoke all on public.telegram_report_token from anon, authenticated;

create or replace function public.telegram_token_ok(_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.telegram_report_token t
    where t.token_hash = encode(sha256(convert_to(coalesce(_token, ''), 'utf8')), 'hex')
  );
$function$;

revoke all on function public.telegram_token_ok(text) from anon, authenticated;

create or replace function public.telegram_due_reports(_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row record;
  v_report jsonb;
  v_refunds jsonb;
  v_out jsonb := '[]'::jsonb;
  v_today date;
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  for v_row in
    select s.tenant_id,
           s.telegram_chat_id,
           t.name,
           t.currency,
           t.timezone,
           (now() at time zone t.timezone)::date as today,
           extract(hour from (now() at time zone t.timezone))::int as hour_now,
           s.send_hour,
           (select m.user_id from public.memberships m
             where m.tenant_id = s.tenant_id and m.role = 'owner' and m.is_active
             order by m.created_at limit 1) as owner_id
    from public.tenant_report_settings s
    join public.tenants t on t.id = s.tenant_id
    where s.enabled
      and s.channel in ('telegram', 'both')
      and s.telegram_chat_id is not null
      and (s.last_sent_on is null or s.last_sent_on < (now() at time zone t.timezone)::date)
  loop
    if v_row.hour_now <> v_row.send_hour then
      continue;
    end if;
    if v_row.owner_id is null then
      continue;
    end if;
    v_today := v_row.today;

    -- The report functions read the caller from the JWT claims; act as the owner.
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', v_row.owner_id, 'role', 'authenticated')::text,
      true
    );

    v_report := public.detailed_profit_report(v_row.tenant_id, null, v_today, v_today, null);
    begin
      v_refunds := public.refunds_summary(v_row.tenant_id, null, v_today, v_today);
    exception when others then
      v_refunds := null;
    end;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'tenant_id', v_row.tenant_id,
      'chat_id', v_row.telegram_chat_id,
      'cafe_name', v_row.name,
      'currency', v_row.currency,
      'today', v_today,
      'orders_count', coalesce((v_report->'sales'->>'orders_count')::int, 0),
      'net_sales', coalesce((v_report->'sales'->>'net_sales')::numeric, 0),
      'fifo_cogs', (v_report->'costs'->>'fifo_cogs')::numeric,
      'gross_profit', (v_report->'profit'->>'gross_profit')::numeric,
      'net_profit', (v_report->'profit'->>'net_profit')::numeric,
      'uncosted_items', coalesce((v_report->'costs'->>'uncosted_items')::int, 0),
      'expenses_total', (v_report->'expenses'->>'total')::numeric,
      'refunds_amount', (v_refunds->>'amount')::numeric,
      'refunds_count', (v_refunds->>'count')::int
    ));

  end loop;

  return v_out;
end;
$function$;

create or replace function public.telegram_bind_chat(_token text, _code text, _chat_id bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;
  return public.bind_telegram_chat(_code, _chat_id);
end;
$function$;

create or replace function public.telegram_mark_sent(_token text, _tenant uuid, _day date)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;
  update public.tenant_report_settings
  set last_sent_on = _day, updated_at = now()
  where tenant_id = _tenant;
end;
$function$;

grant execute on function public.telegram_mark_sent(text, uuid, date) to anon, authenticated;
grant execute on function public.telegram_due_reports(text) to anon, authenticated;
grant execute on function public.telegram_bind_chat(text, text, bigint) to anon, authenticated;

commit;
