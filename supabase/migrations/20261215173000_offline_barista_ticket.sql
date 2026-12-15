-- The paper the till prints for a sale it took with no connection.
--
-- An offline sale reaches the barista on paper from the till's own printer,
-- because the station is on the server and the server has not heard about the
-- sale yet. When the queue replays, the station must not print that same round
-- again: the round is marked here, on the order itself, before the order is
-- sent to the barista, so the station's poll can never catch it unmarked.

begin;

alter table public.orders
  add column if not exists offline_barista_ticket_rounds integer[] not null default '{}';

comment on column public.orders.offline_barista_ticket_rounds is
  'Rounds whose barista ticket was printed at the till while the sale was offline. The station shows them and does not reprint.';

-- One extra argument, with a default, so a caller that does not print a ticket
-- keeps working. The old three-argument signature has to go: with both in place
-- a three-argument call is ambiguous and PostgREST refuses it.
drop function if exists public.mark_order_offline_origin(uuid, timestamp with time zone, text);

create or replace function public.mark_order_offline_origin(
  _order uuid,
  _captured_at timestamp with time zone,
  _device text,
  _barista_rounds integer[] default null
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;
  if _captured_at is null then
    return;
  end if;

  select * into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if v_order.created_by is distinct from v_uid
     and not public.platform_admin_has_operational_support_session(v_order.tenant_id) then
    raise exception 'ليس لديك صلاحية تعديل هذا الطلب';
  end if;

  update public.orders
  set offline_captured_at = coalesce(offline_captured_at, _captured_at),
      offline_device = coalesce(offline_device, nullif(btrim(coalesce(_device, '')), '')),
      offline_barista_ticket_rounds = case
        when _barista_rounds is null or cardinality(_barista_rounds) = 0 then offline_barista_ticket_rounds
        else _barista_rounds
      end
  where id = _order;
end;
$function$;

grant execute on function public.mark_order_offline_origin(uuid, timestamp with time zone, text, integer[]) to authenticated;

commit;
