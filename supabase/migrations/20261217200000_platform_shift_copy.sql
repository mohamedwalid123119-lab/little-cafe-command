-- The platform owner sees every cafe's shift close, in his own chat.
--
-- Two changes, both additive:
--   1. A closed shift is queued for every cafe, not only the cafes that linked a
--      Telegram chat. Until now a cafe with no chat produced no row at all, so its
--      shifts could never reach anyone; the platform copy is what carries them now.
--   2. telegram_platform_due_shifts hands the Worker the queued closes of cafes that
--      have no working Telegram channel, so the platform copy is the only copy and
--      no cafe is ever sent the same report twice.
--
-- Cafes that do have a Telegram chat keep the existing path: their own chats, plus
-- one platform copy added in the Worker with a dedupe on the chat id.

begin;

create or replace function public.enqueue_shift_report()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_payload jsonb;
begin
  if new.status <> 'closed' or coalesce(old.status, '') = 'closed' then
    return new;
  end if;

  -- Queued for every closed shift: the platform owner's copy does not depend on the
  -- cafe having linked a chat of its own.
  v_payload := public.shift_close_payload(new.id);
  if v_payload is null then
    return new;
  end if;

  insert into public.telegram_outbox (tenant_id, kind, payload)
  values (new.tenant_id, 'shift', v_payload);

  return new;
end;
$function$;

/**
 * The queued shift closes of cafes that have no working Telegram chat: the Worker
 * sends these to the platform owner's own chat and marks them sent. A cafe that has
 * a chat is excluded here, because the normal report path already carries its copy.
 */
create or replace function public.telegram_platform_due_shifts(_token text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_out jsonb;
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.created_at), '[]'::jsonb)
  into v_out
  from (
    select o.id as outbox_id,
           o.tenant_id,
           o.kind,
           o.payload,
           o.created_at,
           coalesce(nullif(btrim(t.name), ''), 'كافيه ' || left(t.id::text, 8)) as cafe_name,
           t.currency,
           t.timezone
    from public.telegram_outbox o
    join public.tenants t on t.id = o.tenant_id
    where o.sent_at is null
      and o.kind = 'shift'
      and not exists (
        select 1
        from public.tenant_report_settings s
        where s.tenant_id = o.tenant_id
          and s.enabled
          and s.channel in ('telegram', 'both')
          and s.telegram_chat_id is not null
      )
    order by o.created_at
    limit 20
  ) q;

  return v_out;
end;
$function$;

commit;
