begin;

drop policy if exists platform_admin_read_own_support_sessions on public.platform_support_sessions;
create policy platform_staff_read_own_support_sessions
on public.platform_support_sessions
for select to authenticated
using (
  actor_id = auth.uid()
  and (
    public.has_role(auth.uid(), 'platform_admin'::public.app_role)
    or public.has_role(auth.uid(), 'platform_support'::public.app_role)
  )
);

create or replace function private.platform_admin_has_operational_support_session(_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select auth.uid() is not null
    and (
      public.has_role(auth.uid(), 'platform_admin'::public.app_role)
      or public.has_role(auth.uid(), 'platform_support'::public.app_role)
    )
    and exists (
      select 1 from public.platform_support_sessions s
      where s.tenant_id = _tenant
        and s.actor_id = auth.uid()
        and s.access_mode = 'operational'
        and s.ended_at is null
        and s.expires_at > now()
    );
$function$;

create or replace function public.platform_admin_start_support_session(
  _tenant_id uuid,
  _reason text,
  _duration_minutes integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_tenant_name text;
  v_session_id uuid;
  v_expires_at timestamptz;
begin
  if v_actor is null or not (
    public.has_role(v_actor, 'platform_admin'::public.app_role)
    or public.has_role(v_actor, 'platform_support'::public.app_role)
  ) then
    raise exception 'غير مصرح: جلسات الدعم لموظفي المنصة فقط' using errcode = '42501';
  end if;

  if nullif(trim(_reason), '') is null or length(trim(_reason)) < 5 then
    raise exception 'اكتب سببًا واضحًا لجلسة الدعم';
  end if;

  if _duration_minutes not between 5 and 60 then
    raise exception 'مدة جلسة الدعم يجب أن تكون بين 5 و60 دقيقة';
  end if;

  select name into v_tenant_name from public.tenants where id = _tenant_id;
  if not found then raise exception 'الكافيه غير موجود'; end if;

  update public.platform_support_sessions
  set ended_at = now(), ended_reason = 'expired'
  where actor_id = v_actor and ended_at is null and expires_at <= now();

  if exists (
    select 1 from public.platform_support_sessions
    where actor_id = v_actor and ended_at is null and expires_at > now()
  ) then
    raise exception 'أنهِ جلسة الدعم الحالية قبل فتح جلسة جديدة';
  end if;

  v_expires_at := now() + make_interval(mins => _duration_minutes);
  insert into public.platform_support_sessions
    (tenant_id, actor_id, reason, access_mode, expires_at)
  values (_tenant_id, v_actor, trim(_reason), 'operational', v_expires_at)
  returning id into v_session_id;

  insert into public.audit_logs
    (tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  values (
    null, v_actor, 'support_session.started', 'support_session', v_session_id,
    'بدأت جلسة تشغيل إداري للمنشأة: ' || v_tenant_name,
    jsonb_build_object(
      'tenant_id', _tenant_id, 'reason', trim(_reason),
      'access_mode', 'operational', 'expires_at', v_expires_at
    )
  );

  return v_session_id;
end;
$function$;

create or replace function public.platform_admin_end_support_session(
  _session_id uuid,
  _reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_session public.platform_support_sessions%rowtype;
  v_tenant_name text;
begin
  if v_actor is null or not (
    public.has_role(v_actor, 'platform_admin'::public.app_role)
    or public.has_role(v_actor, 'platform_support'::public.app_role)
  ) then
    raise exception 'غير مصرح: إنهاء جلسة الدعم لموظفي المنصة فقط'
      using errcode = '42501';
  end if;

  update public.platform_support_sessions
  set ended_at = now(),
      ended_reason = coalesce(nullif(trim(_reason), ''), 'closed_by_staff')
  where id = _session_id
    and actor_id = v_actor
    and ended_at is null
  returning * into v_session;

  if not found then raise exception 'جلسة الدعم غير موجودة أو منتهية'; end if;

  select name into v_tenant_name from public.tenants where id = v_session.tenant_id;

  insert into public.audit_logs (
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  ) values (
    null, v_actor, 'support_session.ended', 'support_session', _session_id,
    'انتهت جلسة الدعم: ' || coalesce(v_tenant_name, v_session.tenant_id::text),
    jsonb_build_object(
      'tenant_id', v_session.tenant_id, 'reason', v_session.reason,
      'ended_reason', v_session.ended_reason, 'started_at', v_session.created_at,
      'expires_at', v_session.expires_at
    )
  );
end;
$function$;

create or replace function public.platform_admin_list_platform_staff()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_result jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: إدارة فريق المنصة لمالك المنصة فقط' using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'user_id', ur.user_id,
        'email', u.email,
        'role', ur.role::text,
        'created_at', ur.created_at
      )
      order by case ur.role::text when 'platform_admin' then 1 else 2 end, u.email
    ),
    '[]'::jsonb
  )
  into v_result
  from public.user_roles ur
  join auth.users u on u.id = ur.user_id
  where ur.role in (
    'platform_admin'::public.app_role,
    'platform_support'::public.app_role
  );

  return v_result;
end;
$function$;

create or replace function public.platform_admin_set_platform_support_role(
  _email text,
  _enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_user_id uuid;
  v_email text;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: تعديل فريق المنصة لمالك المنصة فقط' using errcode = '42501';
  end if;

  if nullif(trim(_email), '') is null then
    raise exception 'اكتب البريد الإلكتروني للحساب';
  end if;

  select id, email::text
  into v_user_id, v_email
  from auth.users
  where lower(email) = lower(trim(_email))
  limit 1;

  if not found then
    raise exception 'لا يوجد حساب مسجل بهذا البريد الإلكتروني';
  end if;

  if _enabled then
    if exists (
      select 1 from public.user_roles
      where user_id = v_user_id
        and role = 'platform_admin'::public.app_role
    ) then
      raise exception 'هذا الحساب يمتلك صلاحية مالك المنصة بالفعل';
    end if;

    insert into public.user_roles (user_id, role)
    values (v_user_id, 'platform_support'::public.app_role)
    on conflict (user_id, role) do nothing;
  else
    delete from public.user_roles
    where user_id = v_user_id
      and role = 'platform_support'::public.app_role;
  end if;

  insert into public.audit_logs (
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  ) values (
    null,
    v_actor,
    case when _enabled then 'platform_support_role.granted' else 'platform_support_role.revoked' end,
    'platform_staff',
    v_user_id,
    case when _enabled then 'تم منح صلاحية دعم المنصة' else 'تم إلغاء صلاحية دعم المنصة' end || ': ' || coalesce(v_email, trim(_email)),
    jsonb_build_object('user_id', v_user_id, 'email', v_email, 'role', 'platform_support', 'enabled', _enabled)
  );

  return coalesce(_enabled, false);
end;
$function$;

create or replace function public.platform_support_list_tenants(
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
  v_page integer := greatest(coalesce(_page, 1), 1);
  v_size integer := least(greatest(coalesce(_page_size, 50), 1), 100);
  v_search text := nullif(trim(coalesce(_search, '')), '');
  v_status text := coalesce(nullif(trim(_status), ''), 'all');
  v_result jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_support'::public.app_role) then
    raise exception 'غير مصرح: هذه البيانات لموظفي الدعم فقط' using errcode = '42501';
  end if;

  with filtered as (
    select t.id, t.name, t.phone, t.city, t.status, t.created_at
    from public.tenants t
    where (v_status = 'all' or t.status::text = v_status)
      and (
        v_search is null
        or t.name ilike '%' || v_search || '%'
        or coalesce(t.phone, '') ilike '%' || v_search || '%'
        or coalesce(t.city, '') ilike '%' || v_search || '%'
        or t.id::text ilike '%' || v_search || '%'
      )
  ),
  page_rows as (
    select * from filtered
    order by created_at desc
    limit v_size offset ((v_page - 1) * v_size)
  )
  select jsonb_build_object(
    'page', v_page,
    'page_size', v_size,
    'total_count', (select count(*) from filtered),
    'items', coalesce(
      (select jsonb_agg(to_jsonb(p) order by p.created_at desc) from page_rows p),
      '[]'::jsonb
    )
  )
  into v_result;

  return v_result;
end;
$function$;

create or replace function public.platform_support_overview_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_total bigint;
  v_active bigint;
  v_new bigint;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_support'::public.app_role) then
    raise exception 'غير مصرح: ملخص المنصة لموظفي الدعم فقط' using errcode = '42501';
  end if;

  select count(*),
         count(*) filter (where status = 'active'::public.tenant_status),
         count(*) filter (where created_at >= date_trunc('month', now()))
  into v_total, v_active, v_new
  from public.tenants;

  return jsonb_build_object(
    'total', v_total,
    'active', v_active,
    'trial', 0,
    'attention', 0,
    'new_this_month', v_new,
    'active_plans', 0
  );
end;
$function$;

create or replace function public.platform_support_list_audit_events(
  _page integer default 1,
  _page_size integer default 50,
  _search text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_page integer := greatest(coalesce(_page, 1), 1);
  v_size integer := least(greatest(coalesce(_page_size, 50), 1), 100);
  v_search text := nullif(trim(coalesce(_search, '')), '');
  v_total bigint;
  v_items jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_support'::public.app_role) then
    raise exception 'غير مصرح: سجل جلسات الدعم لموظفي الدعم فقط' using errcode = '42501';
  end if;

  select count(*) into v_total
  from public.audit_logs al
  left join public.tenants t on t.id = al.tenant_id
  where al.actor_id = v_actor
    and al.action in ('support_session.started', 'support_session.ended')
    and (
      v_search is null
      or coalesce(al.summary, '') ilike '%' || v_search || '%'
      or coalesce(t.name, '') ilike '%' || v_search || '%'
    );

  select coalesce(jsonb_agg(to_jsonb(page_rows) order by page_rows.created_at desc), '[]'::jsonb)
  into v_items
  from (
    select
      al.id,
      al.tenant_id,
      t.name as tenant_name,
      al.actor_id,
      u.email::text as actor_email,
      al.action,
      al.entity_type,
      al.entity_id,
      al.summary,
      al.details,
      al.created_at
    from public.audit_logs al
    left join public.tenants t on t.id = al.tenant_id
    left join auth.users u on u.id = al.actor_id
    where al.actor_id = v_actor
      and al.action in ('support_session.started', 'support_session.ended')
      and (
        v_search is null
        or coalesce(al.summary, '') ilike '%' || v_search || '%'
        or coalesce(t.name, '') ilike '%' || v_search || '%'
      )
    order by al.created_at desc
    limit v_size offset (v_page - 1) * v_size
  ) page_rows;

  return jsonb_build_object(
    'page', v_page,
    'page_size', v_size,
    'total_count', v_total,
    'items', v_items
  );
end;
$function$;

revoke all on function private.platform_admin_has_operational_support_session(uuid) from public, anon, authenticated;
revoke execute on function public.platform_admin_has_operational_support_session(uuid) from public, anon;
revoke execute on function public.platform_admin_start_support_session(uuid, text, integer) from public, anon;
revoke execute on function public.platform_admin_end_support_session(uuid, text) from public, anon;

grant execute on function public.platform_admin_has_operational_support_session(uuid) to authenticated;
grant execute on function public.platform_admin_start_support_session(uuid, text, integer) to authenticated;
grant execute on function public.platform_admin_end_support_session(uuid, text) to authenticated;

revoke execute on function public.platform_admin_list_platform_staff() from public, anon;
revoke execute on function public.platform_admin_set_platform_support_role(text, boolean) from public, anon;
revoke execute on function public.platform_support_list_tenants(integer, integer, text, text) from public, anon;
revoke execute on function public.platform_support_overview_summary() from public, anon;
revoke execute on function public.platform_support_list_audit_events(integer, integer, text) from public, anon;

grant execute on function public.platform_admin_list_platform_staff() to authenticated;
grant execute on function public.platform_admin_set_platform_support_role(text, boolean) to authenticated;
grant execute on function public.platform_support_list_tenants(integer, integer, text, text) to authenticated;
grant execute on function public.platform_support_overview_summary() to authenticated;
grant execute on function public.platform_support_list_audit_events(integer, integer, text) to authenticated;

commit;
