-- What a cafe is really doing, who can run the platform, and analytics that
-- exclude the test tenants it says it excludes.
--
-- Additive only: one new table, three new read RPCs, one role RPC, and the
-- analytics function re-created with the exclusion it always claimed.

begin;

-- ---------------------------------------------------------------------------
-- 1) Test cafes the platform owner never wants counted as customers.
-- ---------------------------------------------------------------------------
create table if not exists public.platform_analytics_exclusions (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.platform_analytics_exclusions enable row level security;
revoke all on public.platform_analytics_exclusions from anon, authenticated;
grant select on public.platform_analytics_exclusions to authenticated;

drop policy if exists platform_admin_read_analytics_exclusions on public.platform_analytics_exclusions;
create policy platform_admin_read_analytics_exclusions on public.platform_analytics_exclusions
  for select to authenticated using (public.has_role(auth.uid(), 'platform_admin'::public.app_role));

-- The demo cafe is a test account, so it leaves the customer numbers now. This
-- writes to the platform's own exclusion list, never to the cafe's row.
insert into public.platform_analytics_exclusions (tenant_id, note)
select t.id, 'حساب تجريبي تابع للمنصة'
from public.tenants t
where t.name = 'كافيه تجريبي' and coalesce(t.is_demo, false) = false
on conflict (tenant_id) do nothing;

create or replace function public.platform_admin_set_analytics_exclusion(_tenant_id uuid, _excluded boolean, _reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;
  if coalesce(_excluded, false) then
    insert into public.platform_analytics_exclusions (tenant_id, note, created_by)
    values (_tenant_id, nullif(trim(coalesce(_reason, '')), ''), v_actor)
    on conflict (tenant_id) do update set note = excluded.note;
  else
    delete from public.platform_analytics_exclusions where tenant_id = _tenant_id;
  end if;
  insert into public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  values (_tenant_id, v_actor,
    case when coalesce(_excluded, false) then 'analytics.excluded' else 'analytics.included' end,
    'tenant', _tenant_id,
    case when coalesce(_excluded, false) then 'استبعاد كافيه من تحليلات المنصة' else 'إرجاع كافيه لتحليلات المنصة' end,
    jsonb_build_object('reason', _reason));
  return coalesce(_excluded, false);
end;
$function$;

revoke all on function public.platform_admin_set_analytics_exclusion(uuid,boolean,text) from public, anon;
grant execute on function public.platform_admin_set_analytics_exclusion(uuid,boolean,text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2) The analytics the panel promises: test accounts out.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_admin_sales_analytics(
  _from timestamptz,
  _to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_from timestamptz := coalesce(_from, now() - interval '30 days');
  v_to timestamptz := coalesce(_to, now());
  v_result jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح: تقارير المنصة لمالك المنصة فقط'
      USING ERRCODE = '42501';
  END IF;
  IF v_from >= v_to THEN RAISE EXCEPTION 'الفترة الزمنية غير صالحة'; END IF;

  WITH windowed_orders AS (
    SELECT o.tenant_id, o.status, o.total, o.created_at
    FROM public.orders o
    WHERE o.created_at >= v_from AND o.created_at <= v_to
  ),
  tenant_rollup AS (
    SELECT
      t.id AS tenant_id,
      t.name,
      t.status AS tenant_status,
      t.created_at AS joined_at,
      count(o.tenant_id)::bigint AS activity_count,
      count(o.tenant_id) FILTER (WHERE o.status = 'completed')::bigint AS completed_orders,
      coalesce(sum(o.total) FILTER (WHERE o.status = 'completed'), 0)::numeric AS completed_order_value,
      max(o.created_at) AS last_activity
    FROM public.tenants t
    LEFT JOIN windowed_orders o ON o.tenant_id = t.id
    WHERE NOT t.is_demo
      AND t.status <> 'cancelled'::public.tenant_status
      AND NOT EXISTS (SELECT 1 FROM public.platform_analytics_exclusions x WHERE x.tenant_id = t.id)
    GROUP BY t.id, t.name, t.status, t.created_at
  ),
  status_rollup AS (
    SELECT status, count(*)::bigint AS order_count
    FROM windowed_orders
    GROUP BY status
  )
  SELECT jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'totals', (
      SELECT jsonb_build_object(
        'cafes', count(*),
        'cafes_with_completed_orders', count(*) FILTER (WHERE completed_orders > 0),
        'order_activity', coalesce(sum(activity_count), 0),
        'completed_orders', coalesce(sum(completed_orders), 0),
        'completed_order_value', coalesce(sum(completed_order_value), 0)
      )
      FROM tenant_rollup
    ),
    'status_breakdown', (
      SELECT coalesce(jsonb_object_agg(status, order_count), '{}'::jsonb)
      FROM status_rollup
    ),
    'top_sales', (
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      FROM (
        SELECT * FROM tenant_rollup
        WHERE completed_order_value > 0
        ORDER BY completed_order_value DESC, completed_orders DESC
        LIMIT 10
      ) x
    ),
    'lowest_sales', (
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      FROM (
        SELECT * FROM tenant_rollup
        ORDER BY completed_order_value ASC, completed_orders ASC, name
        LIMIT 10
      ) x
    ),
    'most_active', (
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      FROM (
        SELECT * FROM tenant_rollup
        ORDER BY activity_count DESC, last_activity DESC NULLS LAST
        LIMIT 10
      ) x
    ),
    'least_active', (
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
      FROM (
        SELECT * FROM tenant_rollup
        ORDER BY activity_count ASC, last_activity ASC NULLS FIRST
        LIMIT 10
      ) x
    )
  ) INTO v_result;

  RETURN v_result;
END;
$function$;


revoke all on function public.platform_admin_sales_analytics(timestamptz,timestamptz) from public, anon;
grant execute on function public.platform_admin_sales_analytics(timestamptz,timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) What one cafe is actually doing.
-- ---------------------------------------------------------------------------
create or replace function public.platform_admin_tenant_usage(_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_actor uuid := auth.uid();
  v_out jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'last_order_at', (select max(o.created_at) from public.orders o where o.tenant_id = _tenant_id),
    'orders_7d', (select count(*) from public.orders o where o.tenant_id = _tenant_id and o.created_at >= now() - interval '7 days'),
    'orders_30d', (select count(*) from public.orders o where o.tenant_id = _tenant_id and o.created_at >= now() - interval '30 days'),
    'sales_30d', (select coalesce(sum(o.total), 0) from public.orders o where o.tenant_id = _tenant_id and o.status = 'completed' and o.created_at >= now() - interval '30 days'),
    'last_shift_at', (select max(s.closed_at) from public.cash_sessions s where s.tenant_id = _tenant_id),
    'shifts_30d', (select count(*) from public.cash_sessions s where s.tenant_id = _tenant_id and s.opened_at >= now() - interval '30 days'),
    'staff_total', (select count(*) from public.memberships m where m.tenant_id = _tenant_id and coalesce(m.is_active, true)),
    'last_owner_sign_in', (
      select max(u.last_sign_in_at)
      from public.memberships m
      join auth.users u on u.id = m.user_id
      where m.tenant_id = _tenant_id and m.role = 'owner'::public.tenant_role
    ),
    'daily', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.day)
      from (
        select date_trunc('day', o.created_at)::date as day,
               count(*) as orders,
               coalesce(sum(o.total) filter (where o.status = 'completed'), 0) as sales
        from public.orders o
        where o.tenant_id = _tenant_id and o.created_at >= now() - interval '30 days'
        group by 1
      ) d
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$function$;

revoke all on function public.platform_admin_tenant_usage(uuid) from public, anon;
grant execute on function public.platform_admin_tenant_usage(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) Platform roles: a second owner, not only support staff.
-- ---------------------------------------------------------------------------
create or replace function public.platform_admin_set_platform_role(
  _email text,
  _role text,
  _enabled boolean,
  _reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_user uuid;
  v_email text;
  v_role public.app_role;
  v_admins integer;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: إدارة فريق المنصة لمالك المنصة فقط' using errcode = '42501';
  end if;
  if _role not in ('platform_admin', 'platform_support') then
    raise exception 'الدور غير صالح';
  end if;
  if coalesce(length(trim(coalesce(_reason, ''))), 0) < 5 then
    raise exception 'اكتب سبب التغيير';
  end if;

  v_role := _role::public.app_role;

  select id, email::text into v_user, v_email
  from auth.users where lower(email) = lower(trim(coalesce(_email, ''))) limit 1;
  if not found then
    raise exception 'مفيش حساب مسجل بالبريد ده';
  end if;

  if coalesce(_enabled, false) then
    insert into public.user_roles (user_id, role) values (v_user, v_role)
    on conflict (user_id, role) do nothing;
  else
    if v_role = 'platform_admin'::public.app_role then
      select count(*) into v_admins from public.user_roles where role = 'platform_admin'::public.app_role;
      if v_admins <= 1 then
        raise exception 'مينفعش تشيل صلاحية مالك المنصة الوحيد';
      end if;
    end if;
    delete from public.user_roles where user_id = v_user and role = v_role;
  end if;

  insert into public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  values (null, v_actor,
    case when coalesce(_enabled, false) then 'platform_role.granted' else 'platform_role.revoked' end,
    'platform_staff', v_user,
    case when coalesce(_enabled, false) then 'منح دور في فريق المنصة' else 'سحب دور من فريق المنصة' end || ': ' || coalesce(v_email, _email) || ' · ' || _role,
    jsonb_build_object('email', v_email, 'role', _role, 'enabled', _enabled, 'reason', _reason));

  return jsonb_build_object('user_id', v_user, 'email', v_email, 'role', _role, 'enabled', coalesce(_enabled, false));
end;
$function$;

revoke all on function public.platform_admin_set_platform_role(text,text,boolean,text) from public, anon;
grant execute on function public.platform_admin_set_platform_role(text,text,boolean,text) to authenticated;

commit;
