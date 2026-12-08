-- A report for every shift close, sent to the bound Telegram chat.
--
-- Closing a shift happens in the till and can happen at any hour, so the report
-- cannot wait for the daily 9am tick. Closing a shift now writes one queued row
-- with that shift's own figures, and the Worker's tick drains the queue through
-- the same guarded send the daily report uses. One row per shift, so two shifts
-- in a day are two messages.
create table if not exists public.telegram_outbox (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('shift', 'stocktake')),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists idx_telegram_outbox_pending
  on public.telegram_outbox(tenant_id, created_at)
  where sent_at is null;

alter table public.telegram_outbox enable row level security;
revoke all on public.telegram_outbox from anon, authenticated;

create or replace function public.enqueue_shift_report()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_settings record;
  v_orders int;
  v_sales numeric;
  v_cash numeric;
  v_card numeric;
  v_wallet numeric;
begin
  if new.status <> 'closed' or coalesce(old.status, '') = 'closed' then
    return new;
  end if;

  select s.telegram_chat_id, s.enabled, s.channel
    into v_settings
  from public.tenant_report_settings s
  where s.tenant_id = new.tenant_id;

  if v_settings.telegram_chat_id is null
     or not coalesce(v_settings.enabled, false)
     or coalesce(v_settings.channel, '') not in ('telegram', 'both') then
    return new;
  end if;

  -- The shift's own sales: what was collected against this session, ignoring
  -- deleted, cancelled and voided orders.
  select count(*),
         coalesce(sum(o.total), 0),
         coalesce(sum(case when o.payment_method = 'cash' then o.total else 0 end), 0),
         coalesce(sum(case when o.payment_method = 'card' then o.total else 0 end), 0),
         coalesce(sum(case when o.payment_method = 'wallet' then o.total else 0 end), 0)
    into v_orders, v_sales, v_cash, v_card, v_wallet
  from public.orders o
  where o.cash_session_id = new.id
    and o.deleted_at is null
    and o.payment_status = 'paid'
    and o.status not in ('cancelled', 'voided');

  insert into public.telegram_outbox (tenant_id, kind, payload)
  values (new.tenant_id, 'shift', jsonb_build_object(
    'session_id', new.id,
    'branch_id', new.branch_id,
    'opened_at', new.opened_at,
    'closed_at', coalesce(new.closed_at, now()),
    'opening_balance', new.opening_balance,
    'expected_balance', new.expected_balance,
    'closing_balance', new.closing_balance,
    'orders_count', v_orders,
    'sales', v_sales,
    'cash_sales', v_cash,
    'card_sales', v_card,
    'wallet_sales', v_wallet
  ));

  return new;
end;
$function$;

drop trigger if exists cash_sessions_shift_report on public.cash_sessions;
create trigger cash_sessions_shift_report
  after update on public.cash_sessions
  for each row execute function public.enqueue_shift_report();

create or replace function public.telegram_mark_outbox_sent(_token text, _id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;
  update public.telegram_outbox
  set sent_at = now()
  where id = _id and sent_at is null;
end;
$function$;

-- The daily list keeps its shape and now also carries whatever queued reports are
-- waiting, marked with a kind so the Worker renders the right message.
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
