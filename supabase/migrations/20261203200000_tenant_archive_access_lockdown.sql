
create table if not exists public.tenant_archive_membership_states (
  membership_id uuid primary key references public.memberships(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  was_active boolean not null,
  archived_at timestamptz not null default now()
);
create index if not exists tenant_archive_membership_states_tenant_idx
  on public.tenant_archive_membership_states(tenant_id);
alter table public.tenant_archive_membership_states enable row level security;

create or replace function public.prevent_active_membership_for_archived_tenant()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if new.is_active and exists (
    select 1 from public.tenants t where t.id = new.tenant_id and t.is_archived
  ) then
    raise exception 'الكافيه مؤرشف ولا يمكن تفعيل عضوياته قبل استعادته';
  end if;
  return new;
end;
$function$;

drop trigger if exists memberships_block_archived_tenant_activation on public.memberships;
create trigger memberships_block_archived_tenant_activation
before insert or update of tenant_id, is_active on public.memberships
for each row execute function public.prevent_active_membership_for_archived_tenant();

create or replace function private.platform_admin_archive_tenant(_tenant_id uuid, _archive boolean, _reason text)
returns void language plpgsql security definer set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_tenant public.tenants%rowtype;
  v_reason text := nullif(trim(coalesce(_reason, '')), '');
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: أرشفة الكافيهات لمالك المنصة فقط' using errcode = '42501';
  end if;
  if _tenant_id is null or v_reason is null or length(v_reason) < 5 then
    raise exception 'يجب تحديد الكافيه وكتابة سبب لا يقل عن 5 أحرف';
  end if;
  select * into v_tenant from public.tenants where id = _tenant_id for update;
  if not found then raise exception 'الكافيه غير موجود'; end if;
  if v_tenant.is_archived = _archive then
    if _archive then raise exception 'الكافيه مؤرشف بالفعل';
    else raise exception 'الكافيه غير مؤرشف بالفعل'; end if;
  end if;
  if _archive then
    insert into public.tenant_archive_membership_states(membership_id,tenant_id,was_active)
    select m.id,m.tenant_id,m.is_active from public.memberships m
    where m.tenant_id=_tenant_id on conflict (membership_id) do nothing;
    update public.tenants set is_archived=true,archived_at=now(),archived_by=v_actor,
      archive_reason=v_reason,updated_at=now() where id=_tenant_id;
    update public.memberships set is_active=false,updated_at=now()
      where tenant_id=_tenant_id and is_active=true;
    update public.platform_support_sessions set ended_at=now(),ended_reason='tenant_archived'
      where tenant_id=_tenant_id and ended_at is null;
  else
    update public.tenants set is_archived=false,archived_at=null,archived_by=null,
      archive_reason=null,updated_at=now() where id=_tenant_id;
    update public.memberships m set is_active=s.was_active,updated_at=now()
      from public.tenant_archive_membership_states s
      where s.membership_id=m.id and s.tenant_id=_tenant_id;
    delete from public.tenant_archive_membership_states where tenant_id=_tenant_id;
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  values(_tenant_id,v_actor,case when _archive then 'tenant.archived' else 'tenant.restored' end,
    'tenant',_tenant_id,
    case when _archive then 'أرشفة الكافيه وإيقاف عضوياته' else 'استعادة الكافيه وعضوياته السابقة' end,
    jsonb_build_object('reason',v_reason,'before',jsonb_build_object('is_archived',v_tenant.is_archived),
      'after',jsonb_build_object('is_archived',_archive),
      'memberships_disabled',case when _archive then true else false end));
end;
$function$;
