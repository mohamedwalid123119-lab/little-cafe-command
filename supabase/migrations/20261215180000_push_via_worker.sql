-- Sending the push from the app's own worker.
--
-- The worker that already serves the app can reach a push service, and it is
-- deployed by the deploy that runs on every push to main - so the sender needs no
-- new deployment path and holds no secret of its own. It proves itself to the
-- database with the shared secret the trigger passes along, and the database
-- answers with the devices to wake and the key to sign with.

begin;

-- What the worker needs to send one event, and nothing more. The secret is the
-- only thing that opens it; without it the answer is a bare refusal.
create or replace function public.push_targets(_secret text, _tenant uuid, _roles text[])
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_config public.push_config%rowtype;
  v_subs jsonb;
begin
  select * into v_config from public.push_config where id;
  if not found or _secret is null or _secret <> v_config.shared_secret then
    return jsonb_build_object('ok', false);
  end if;

  if _tenant is null or _roles is null or cardinality(_roles) = 0 then
    return jsonb_build_object('ok', true, 'subscriptions', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id,
           'endpoint', s.endpoint,
           'p256dh', s.p256dh,
           'auth', s.auth
         )), '[]'::jsonb)
  into v_subs
  from public.push_subscriptions s
  where s.tenant_id = _tenant
    and s.muted = false
    and exists (
      select 1
      from public.memberships m
      where m.tenant_id = _tenant
        and m.user_id = s.user_id
        and m.is_active
        and m.deleted_at is null
        and m.role::text = any (_roles)
    );

  return jsonb_build_object(
    'ok', true,
    'subscriptions', v_subs,
    'vapid', jsonb_build_object(
      'public_key', v_config.public_key,
      'private_key', v_config.private_key,
      'subject', v_config.subject
    )
  );
end;
$function$;

-- A device the push service says is gone. Same secret, same rule.
create or replace function public.push_drop(_secret text, _ids uuid[])
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_config public.push_config%rowtype;
begin
  select * into v_config from public.push_config where id;
  if not found or _secret is null or _secret <> v_config.shared_secret then
    return;
  end if;
  if _ids is null or cardinality(_ids) = 0 then
    return;
  end if;
  delete from public.push_subscriptions where id = any (_ids);
end;
$function$;

revoke all on function public.push_targets(text, uuid, text[]) from public;
revoke all on function public.push_drop(text, uuid[]) from public;
grant execute on function public.push_targets(text, uuid, text[]) to anon, authenticated, service_role;
grant execute on function public.push_drop(text, uuid[]) to anon, authenticated, service_role;

-- The queue now hands the event to the app's worker instead of an edge function.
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
begin
  select * into v_config from public.push_config where id;
  if not found then
    return;
  end if;

  begin
    perform net.http_post(
      url := 'https://little-cafe-command.cafeos.workers.dev/api/push/send',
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

commit;
