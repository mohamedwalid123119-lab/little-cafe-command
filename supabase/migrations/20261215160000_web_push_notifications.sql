-- Web push: telling the station about its own work even when the app is closed.
--
-- The app already rings while a station's screen is open. Push is for the phone
-- in a pocket: a subscription per device, and one sender that only wakes the
-- people whose work the event is.
--
-- The VAPID keys are deliberately NOT in this file: the repository is public.
-- They live in public.push_config, which only the service role can read, and are
-- inserted once per project out of band.

begin;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  -- Which station this device is, so its own mute button can silence its pushes.
  station text,
  muted boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (endpoint)
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
create index if not exists push_subscriptions_tenant_idx on public.push_subscriptions (tenant_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions
for all to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

-- The sender's own configuration. No policies, so only the service role (the
-- edge function) can read it.
create table if not exists public.push_config (
  id boolean primary key default true check (id),
  public_key text not null,
  private_key text not null,
  subject text not null default 'mailto:reports@cafeos.app',
  shared_secret text not null,
  created_at timestamptz not null default now()
);

alter table public.push_config enable row level security;

create extension if not exists pg_net;

-- The app server key a device needs before it can subscribe. Public by design;
-- the private half never leaves push_config.
create or replace function public.push_public_key()
returns text
language sql
security definer
set search_path to ''
stable
as $function$
  select public_key from public.push_config where id;
$function$;

grant execute on function public.push_public_key() to authenticated;

/**
 * Hands one event to the sender. Never raises: a notification that cannot be
 * sent must not roll back the sale that caused it.
 */
create or replace function public.push_queue(
  _kind text,
  _tenant uuid,
  _roles text[],
  _title text,
  _body text,
  _url text,
  _tag text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_config public.push_config%rowtype;
  v_url text;
begin
  select * into v_config from public.push_config where id;
  if not found then
    return;
  end if;

  v_url := 'https://xswzbuddfoawsabbhbqu.supabase.co/functions/v1/push-notify';

  begin
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object(
        'kind', _kind,
        'tenant', _tenant,
        'roles', to_jsonb(_roles),
        'title', _title,
        'body', _body,
        'url', _url,
        'tag', _tag
      ),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-secret', v_config.shared_secret
      ),
      timeout_milliseconds := 5000
    );
  exception when others then
    -- The sender being unreachable is not the order's problem.
    null;
  end;
end;
$function$;

revoke all on function public.push_queue(text, uuid, text[], text, text, text, text) from public, anon, authenticated;

-- A round reaching the barista or the shisha station, and a round being ready,
-- are the three moments a station or the floor needs to hear about.
create or replace function public.push_order_events()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_where text;
begin
  v_where := case
    when new.table_label is not null and btrim(new.table_label) <> '' then 'ترابيزة ' || btrim(new.table_label)
    else 'طلب #' || coalesce(new.order_number::text, '')
  end;

  if tg_op = 'INSERT' then
    if coalesce(new.order_source, 'pos') = 'qr' then
      perform public.push_queue(
        'menu_order', new.tenant_id, array['cashier'],
        'طلب جديد من المنيو', v_where || ' — محتاج مراجعة الكاشير',
        '/app/pos', 'menu-order-' || new.id::text
      );
    else
      perform public.push_queue(
        'new_order', new.tenant_id, array['cashier'],
        'طلب جديد من الكابتن', v_where,
        '/app/pos', 'order-' || new.id::text
      );
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if new.barista_status = 'sent' and coalesce(old.barista_status, '') <> 'sent' then
      perform public.push_queue(
        'barista_round', new.tenant_id, array['barista'],
        'جولة جديدة على الباريستا', v_where,
        '/app/barista', 'barista-' || new.id::text || '-' || coalesce(new.barista_status, '')
      );
    end if;

    if new.shisha_status = 'sent' and coalesce(old.shisha_status, '') <> 'sent' then
      perform public.push_queue(
        'shisha_round', new.tenant_id, array['shisha'],
        'جولة شيشة جديدة', v_where,
        '/app/shisha', 'shisha-' || new.id::text || '-' || coalesce(new.shisha_status, '')
      );
    end if;

    if new.barista_preparation_status = 'ready' and coalesce(old.barista_preparation_status, '') <> 'ready' then
      perform public.push_queue(
        'round_ready', new.tenant_id, array['captain', 'manager'],
        'الطلب جاهز للتحصيل', v_where,
        '/app/pos', 'ready-' || new.id::text || '-' || coalesce(new.barista_preparation_status, '')
      );
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists push_order_events on public.orders;
create trigger push_order_events
after insert or update of barista_status, shisha_status, barista_preparation_status
on public.orders
for each row
execute function public.push_order_events();

commit;
