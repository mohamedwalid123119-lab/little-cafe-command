-- Where the daily owner report goes, and how a Telegram chat gets bound to a tenant.
--
-- One row per tenant. channel is email, telegram or both; email is the address the
-- report is sent to; telegram_chat_id is filled when the owner presses start on the
-- bot with the tenant's short link code, so the bot never has to guess who is who.

begin;

create table if not exists public.tenant_report_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  channel text not null default 'email' check (channel in ('email', 'telegram', 'both')),
  email text,
  telegram_chat_id bigint,
  telegram_link_code text unique,
  telegram_linked_at timestamptz,
  send_hour integer not null default 22 check (send_hour between 0 and 23),
  enabled boolean not null default true,
  last_sent_on date,
  updated_at timestamptz not null default now()
);

create index if not exists idx_tenant_report_settings_code
  on public.tenant_report_settings(telegram_link_code);

alter table public.tenant_report_settings enable row level security;

drop policy if exists tenant_report_settings_read on public.tenant_report_settings;
create policy tenant_report_settings_read on public.tenant_report_settings
  for select to authenticated
  using (public.can_perform_action(tenant_id, 'close_shift'));

drop policy if exists tenant_report_settings_write on public.tenant_report_settings;
create policy tenant_report_settings_write on public.tenant_report_settings
  for insert to authenticated
  with check (public.can_perform_action(tenant_id, 'close_shift'));

drop policy if exists tenant_report_settings_update on public.tenant_report_settings;
create policy tenant_report_settings_update on public.tenant_report_settings
  for update to authenticated
  using (public.can_perform_action(tenant_id, 'close_shift'))
  with check (public.can_perform_action(tenant_id, 'close_shift'));

-- Binds an owner's Telegram chat to a tenant, and only through the code the app
-- generated for that tenant. Called by the bot webhook with the service role.
create or replace function public.bind_telegram_chat(_code text, _chat_id bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_tenant uuid;
begin
  update public.tenant_report_settings
  set telegram_chat_id = _chat_id,
      telegram_linked_at = now(),
      updated_at = now()
  where telegram_link_code = btrim(_code)
  returning tenant_id into v_tenant;

  if v_tenant is null then
    raise exception 'كود الربط غير صحيح أو مستخدم من قبل';
  end if;

  return v_tenant;
end;
$function$;

revoke all on function public.bind_telegram_chat(text, bigint) from public, anon, authenticated;
grant execute on function public.bind_telegram_chat(text, bigint) to service_role;

commit;
