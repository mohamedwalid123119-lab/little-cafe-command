
alter table public.tenants
  add column if not exists is_archived boolean not null default false,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users(id) on delete set null,
  add column if not exists archive_reason text;

create index if not exists tenants_archived_created_idx
  on public.tenants (is_archived, created_at desc);

create or replace function private.platform_admin_archive_tenant(
  _tenant_id uuid,
  _archive boolean,
  _reason text
)
returns void
language plpgsql
security definer
set search_path = ''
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

  select * into v_tenant
  from public.tenants
  where id = _tenant_id
  for update;

  if not found then raise exception 'الكافيه غير موجود'; end if;
  if v_tenant.is_archived = _archive then
    raise exception case when _archive then 'الكافيه مؤرشف بالفعل' else 'الكافيه غير مؤرشف بالفعل' end;
  end if;

  if _archive then
    update public.tenants
      set is_archived = true,
          archived_at = now(),
          archived_by = v_actor,
          archive_reason = v_reason,
          updated_at = now()
    where id = _tenant_id;
  else
    update public.tenants
      set is_archived = false,
          archived_at = null,
          archived_by = null,
          archive_reason = null,
          updated_at = now()
    where id = _tenant_id;
  end if;

  insert into public.audit_logs
    (tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  values
    (_tenant_id, v_actor,
     case when _archive then 'tenant.archived' else 'tenant.restored' end,
     'tenant', _tenant_id,
     case when _archive then 'أرشفة الكافيه' else 'استعادة الكافيه من الأرشيف' end,
     jsonb_build_object(
       'reason', v_reason,
       'before', jsonb_build_object('is_archived', v_tenant.is_archived),
       'after', jsonb_build_object('is_archived', _archive)
     ));
end;
$function$;

create or replace function public.platform_admin_archive_tenant(
  _tenant_id uuid,
  _archive boolean,
  _reason text
)
returns void
language sql
security definer
set search_path = ''
as $function$
  select private.platform_admin_archive_tenant(_tenant_id, _archive, _reason);
$function$;

revoke all on function public.platform_admin_archive_tenant(uuid, boolean, text) from public, anon;
grant execute on function public.platform_admin_archive_tenant(uuid, boolean, text) to authenticated;

create or replace function private.platform_admin_list_tenants(
  _page integer default 1,
  _page_size integer default 50,
  _search text default null,
  _status text default 'all'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_page integer := greatest(coalesce(_page,1),1);
  v_size integer := least(greatest(coalesce(_page_size,50),1),100);
  v_search text := nullif(trim(_search),'');
  v_status text := coalesce(nullif(trim(_status),''),'all');
  v_result jsonb;
begin
  if v_actor is null or not public.has_role(v_actor,'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode='42501';
  end if;

  if v_status not in ('all','archived','active','trial','suspended','cancelled') then
    raise exception 'فلتر حالة الكافيه غير صالح';
  end if;

  with filtered as (
    select t.* from public.tenants t
    where
      (case
        when v_status = 'archived' then t.is_archived
        when v_status = 'all' then true
        else not t.is_archived and t.status::text = v_status
      end)
      and (
        v_search is null
        or t.name ilike '%'||v_search||'%'
        or coalesce(t.phone,'') ilike '%'||v_search||'%'
        or coalesce(t.city,'') ilike '%'||v_search||'%'
        or t.id::text ilike '%'||v_search||'%'
      )
  ),
  page_rows as (
    select f.*,
      (select min(s.created_at) from public.subscriptions s where s.tenant_id=f.id) first_subscription_at,
      latest.id latest_subscription_id, latest.status latest_subscription_status,
      latest.current_period_start latest_period_start, latest.current_period_end latest_period_end,
      latest.trial_ends_at latest_trial_ends_at, latest.created_at latest_subscription_created_at,
      latest.plan_name latest_plan_name
    from filtered f
    left join lateral (
      select s.id,s.status,s.current_period_start,s.current_period_end,s.trial_ends_at,s.created_at,p.name_ar plan_name
      from public.subscriptions s
      left join public.subscription_plans p on p.id=s.plan_id
      where s.tenant_id=f.id
      order by s.created_at desc limit 1
    ) latest on true
    order by f.created_at desc
    limit v_size offset ((v_page-1)*v_size)
  )
  select jsonb_build_object(
    'page',v_page,
    'page_size',v_size,
    'total_count',(select count(*) from filtered),
    'items',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',p.id,'name',p.name,'phone',p.phone,'city',p.city,'status',p.status,
        'created_at',p.created_at,'admin_suspension_reason',p.admin_suspension_reason,
        'is_archived',p.is_archived,'archived_at',p.archived_at,
        'archive_reason',p.archive_reason,
        'first_subscription_at',p.first_subscription_at,
        'latest_subscription',case when p.latest_subscription_id is null then null else jsonb_build_object(
          'id',p.latest_subscription_id,'status',p.latest_subscription_status,
          'current_period_start',p.latest_period_start,'current_period_end',p.latest_period_end,
          'trial_ends_at',p.latest_trial_ends_at,'created_at',p.latest_subscription_created_at,
          'plan_name',p.latest_plan_name
        ) end
      ) order by p.created_at desc)
      from page_rows p
    ),'[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$function$;
