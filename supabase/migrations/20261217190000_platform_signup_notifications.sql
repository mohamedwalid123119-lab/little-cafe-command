-- A new cafe signs itself up and the platform owner hears about it in Telegram.
--
-- The Worker is the only holder of the bot token, so the database cannot send the
-- message itself: it queues one row per real signup here, and the Worker sends it
-- (immediately when the signup page asks, and on its own five-minute schedule for
-- anything that was missed). Nothing in this file can fail a signup: the queueing
-- trigger swallows every error.

begin;

create table if not exists public.platform_signup_notifications (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  tenant_name text not null,
  owner_email text,
  owner_phone text,
  signed_up_at timestamptz not null default now(),
  notified_at timestamptz,
  message_id bigint,
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now()
);

comment on table public.platform_signup_notifications is
  'One row per self-service cafe signup, queued for the platform owner''s Telegram notice. Written by the tenants insert trigger, read and marked by the Worker through token-guarded functions.';

alter table public.platform_signup_notifications enable row level security;
revoke all on public.platform_signup_notifications from anon, authenticated;

create index if not exists platform_signup_notifications_pending_idx
  on public.platform_signup_notifications (signed_up_at)
  where notified_at is null;

/**
 * Queues the notice for a real self-signup. The demo tenant, and anything a
 * platform admin or a support session creates, is skipped: only cafes that
 * created themselves are announced.
 */
create or replace function public.queue_platform_signup_notification()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_email text;
begin
  if coalesce(new.is_demo, false) then
    return new;
  end if;

  if new.created_by is null then
    return new;
  end if;

  if exists (
    select 1
    from public.user_roles ur
    where ur.user_id = new.created_by
      and ur.role::text in ('platform_admin', 'platform_support')
  ) then
    return new;
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = new.created_by;

  insert into public.platform_signup_notifications (
    tenant_id, tenant_name, owner_email, owner_phone, signed_up_at
  )
  values (
    new.id, new.name, v_email, new.phone, coalesce(new.created_at, now())
  )
  on conflict (tenant_id) do nothing;

  return new;
exception when others then
  -- A signup must never fail because the platform owner's notice could not be
  -- queued. The cafe is created; the notice is the thing that is lost.
  raise warning 'platform signup notification queue failed for %: %', new.id, sqlerrm;
  return new;
end;
$function$;

drop trigger if exists trg_queue_platform_signup_notification on public.tenants;
create trigger trg_queue_platform_signup_notification
  after insert on public.tenants
  for each row execute function public.queue_platform_signup_notification();

/**
 * The notices still waiting to be sent, for the Worker that holds the bot token.
 * `_tenant` narrows it to one cafe, which is what the signup page asks for right
 * after the tenant is created.
 */
create or replace function public.telegram_pending_signups(_token text, _tenant uuid default null)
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

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'tenant_id', n.tenant_id,
        'tenant_name', n.tenant_name,
        'owner_email', n.owner_email,
        'owner_phone', n.owner_phone,
        'signed_up_at', n.signed_up_at,
        'attempts', n.attempts
      )
      order by n.signed_up_at
    ),
    '[]'::jsonb
  )
  into v_out
  from public.platform_signup_notifications n
  where n.notified_at is null
    and n.attempts < 5
    and (_tenant is null or n.tenant_id = _tenant);

  return v_out;
end;
$function$;

/**
 * Records what Telegram answered for one notice: the message id when it went out,
 * or the reason it did not, so a failed send is retried instead of lost.
 */
create or replace function public.telegram_mark_signup_notified(
  _token text,
  _tenant uuid,
  _sent boolean,
  _message_id bigint default null,
  _error text default null
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  update public.platform_signup_notifications
  set attempts = attempts + 1,
      last_error = _error,
      message_id = coalesce(_message_id, message_id),
      notified_at = case when coalesce(_sent, false) then now() else notified_at end
  where tenant_id = _tenant
    and notified_at is null;
end;
$function$;

commit;
