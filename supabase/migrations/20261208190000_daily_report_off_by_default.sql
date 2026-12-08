-- The daily summary is off. Shift close and stocktake are the reports now.
--
-- A tenant gets no daily summary unless its row says so, and the default is off,
-- so a fresh tenant starts with the reports the owner asked for and nothing else.
-- The renderer, the token guard and the chat binding are untouched: the shift and
-- stocktake reports use the same pipeline.
alter table public.tenant_report_settings
  add column if not exists daily_enabled boolean not null default false;

create or replace function public.telegram_due_reports(_token text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_row record;
  v_report jsonb;
  v_refunds jsonb;
  v_out jsonb := '[]'::jsonb;
  v_today date;
  v_queue record;
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  for v_queue in
    select o.id, o.tenant_id, o.kind, o.payload,
           s.telegram_chat_id,
           coalesce(nullif(btrim(t.name), ''), 'كافيه ' || left(t.id::text, 8)) as name,
           t.currency,
           t.timezone
    from public.telegram_outbox o
    join public.tenant_report_settings s on s.tenant_id = o.tenant_id
    join public.tenants t on t.id = o.tenant_id
    where o.sent_at is null
      and s.telegram_chat_id is not null
      and s.enabled
      and s.channel in ('telegram', 'both')
    order by o.created_at
    limit 20
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'kind', v_queue.kind,
      'outbox_id', v_queue.id,
      'tenant_id', v_queue.tenant_id,
      'chat_id', v_queue.telegram_chat_id,
      'cafe_name', v_queue.name,
      'currency', v_queue.currency,
      'timezone', v_queue.timezone,
      'payload', v_queue.payload
    ));
  end loop;

  for v_row in
    select s.tenant_id,
           s.telegram_chat_id,
           coalesce(nullif(btrim(t.name), ''), 'كافيه ' || left(t.id::text, 8)) as name,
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
      and s.daily_enabled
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
      'kind', 'daily',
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
