-- Every shift close and stocktake report goes to every chat the cafe has linked,
-- not just the first one. A tenant can now have several report chats: the owner's
-- phone and, when the platform team watches a live cafe, a second chat beside it.
-- Nothing here removes a chat: a chat is only gone when someone removes it.

create table if not exists public.tenant_report_chats (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  chat_id bigint not null,
  label text,
  enabled boolean not null default true,
  linked_at timestamptz not null default now(),
  unique (tenant_id, chat_id)
);

alter table public.tenant_report_chats enable row level security;

drop policy if exists tenant_report_chats_read on public.tenant_report_chats;
create policy tenant_report_chats_read on public.tenant_report_chats
  for select using (public.can_perform_action(tenant_id, 'close_shift'::text));

drop policy if exists tenant_report_chats_delete on public.tenant_report_chats;
create policy tenant_report_chats_delete on public.tenant_report_chats
  for delete using (public.can_perform_action(tenant_id, 'close_shift'::text));

insert into public.tenant_report_chats (tenant_id, chat_id, label, linked_at)
select s.tenant_id, s.telegram_chat_id, 'الشات الأساسي', coalesce(s.telegram_linked_at, now())
from public.tenant_report_settings s
where s.telegram_chat_id is not null
on conflict (tenant_id, chat_id) do nothing;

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
  set telegram_link_code = null,
      telegram_linked_at = coalesce(telegram_linked_at, now()),
      telegram_chat_id = coalesce(telegram_chat_id, _chat_id),
      updated_at = now()
  where telegram_link_code = btrim(_code)
  returning tenant_id into v_tenant;

  if v_tenant is null then
    raise exception 'كود الربط غير صحيح أو مستخدم من قبل';
  end if;

  insert into public.tenant_report_chats (tenant_id, chat_id)
  values (v_tenant, _chat_id)
  on conflict (tenant_id, chat_id) do update set enabled = true;

  return v_tenant;
end;
$function$;

create table if not exists public.telegram_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  outbox_id uuid,
  kind text,
  chat_id bigint not null,
  message_id bigint,
  sent_at timestamptz not null default now()
);

create index if not exists telegram_deliveries_tenant_idx on public.telegram_deliveries (tenant_id, sent_at desc);

alter table public.telegram_deliveries enable row level security;

drop policy if exists telegram_deliveries_read on public.telegram_deliveries;
create policy telegram_deliveries_read on public.telegram_deliveries
  for select using (public.can_perform_action(tenant_id, 'close_shift'::text));

create or replace function public.telegram_record_delivery(
  _token text,
  _tenant uuid,
  _outbox uuid,
  _kind text,
  _chat_id bigint,
  _message_id bigint
) returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  insert into public.telegram_deliveries (tenant_id, outbox_id, kind, chat_id, message_id)
  values (_tenant, _outbox, _kind, _chat_id, _message_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.telegram_due_reports(_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
           coalesce((
             select jsonb_agg(c.chat_id order by c.linked_at, c.chat_id)
             from public.tenant_report_chats c
             where c.tenant_id = o.tenant_id and c.enabled
           ), jsonb_build_array(s.telegram_chat_id)) as chat_ids,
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
      'chat_ids', v_queue.chat_ids,
      'cafe_name', v_queue.name,
      'currency', v_queue.currency,
      'timezone', v_queue.timezone,
      'payload', v_queue.payload
    ));
  end loop;

  for v_row in
    select s.tenant_id,
           s.telegram_chat_id,
           coalesce((
             select jsonb_agg(c.chat_id order by c.linked_at, c.chat_id)
             from public.tenant_report_chats c
             where c.tenant_id = s.tenant_id and c.enabled
           ), jsonb_build_array(s.telegram_chat_id)) as chat_ids,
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
      'chat_ids', v_row.chat_ids,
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
$function$

