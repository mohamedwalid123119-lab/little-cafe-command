-- A link code must work once.
--
-- bind_telegram_chat matched the row by telegram_link_code and left the code in
-- place, so the same code could be replayed later to point that tenant at a
-- different chat. The code is now cleared in the same UPDATE that sets the chat
-- id, which also makes the bot's "code already used" reply true.
create or replace function public.bind_telegram_chat(_code text, _chat_id bigint)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
begin
  update public.tenant_report_settings
  set telegram_chat_id = _chat_id,
      telegram_linked_at = now(),
      telegram_link_code = null,
      updated_at = now()
  where telegram_link_code = btrim(_code)
  returning tenant_id into v_tenant;

  if v_tenant is null then
    raise exception 'كود الربط غير صحيح أو مستخدم من قبل';
  end if;

  return v_tenant;
end;
$function$;

-- Two unnamed cafés on one chat were indistinguishable, because an empty tenant
-- name fell back to the same "CAFE OS" header. The tenant id short form keeps
-- each report identifiable; the name is used whenever there is one.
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
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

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
