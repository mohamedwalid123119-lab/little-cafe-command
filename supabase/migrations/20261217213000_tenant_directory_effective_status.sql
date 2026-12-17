-- The cafe directory has to say when a cafe has actually stopped.
--
-- The directory showed the tenant's own status column, and nothing ever rewrites
-- that column when a trial or a paid period runs out: access is refused at read
-- time instead. So a cafe whose month ended a week ago still read "نشط" in the
-- list, and the "expired" filter did not exist at all. This computes the state a
-- cafe is really in — the same rule the cafe's own access check uses — and filters
-- on that, so "منتهي" means the cafe is locked out right now.

create or replace function private.platform_admin_list_tenants(
  _page integer default 1,
  _page_size integer default 50,
  _search text default null,
  _status text default 'all'
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_page integer := greatest(coalesce(_page, 1), 1);
  v_size integer := least(greatest(coalesce(_page_size, 50), 1), 100);
  v_search text := nullif(trim(_search), '');
  v_status text := coalesce(nullif(trim(_status), ''), 'all');
  v_result jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;
  if v_status not in ('all', 'archived', 'active', 'trial', 'expired', 'suspended', 'cancelled', 'past_due', 'paused') then
    raise exception 'فلتر حالة الكافيه غير صالح';
  end if;

  with latest as (
    select distinct on (s.tenant_id)
      s.tenant_id, s.id, s.status, s.current_period_start, s.current_period_end,
      s.trial_ends_at, s.created_at, p.name_ar
    from public.subscriptions s
    left join public.subscription_plans p on p.id = s.plan_id
    order by s.tenant_id, s.created_at desc
  ),
  enriched as (
    select
      t.*,
      l.id as latest_subscription_id,
      l.status as latest_subscription_status,
      l.current_period_start as latest_period_start,
      l.current_period_end as latest_period_end,
      l.trial_ends_at as latest_trial_ends_at,
      l.created_at as latest_subscription_created_at,
      l.name_ar as latest_plan_name,
      (select min(s2.created_at) from public.subscriptions s2 where s2.tenant_id = t.id) as first_subscription_at,
      case
        when coalesce(t.is_archived, false) then 'archived'
        when t.status::text in ('suspended', 'cancelled') then t.status::text
        when l.id is null then t.status::text
        when l.status::text = 'trialing' then
          case when l.trial_ends_at is null or l.trial_ends_at >= now() then 'trial' else 'expired' end
        when l.status::text = 'active' then
          case when l.current_period_end is null or l.current_period_end >= now() then 'active' else 'expired' end
        else l.status::text
      end as effective_status,
      case
        when l.status::text = 'trialing' then l.trial_ends_at
        when l.status::text = 'active' then l.current_period_end
        else coalesce(l.current_period_end, l.trial_ends_at)
      end as effective_period_end
    from public.tenants t
    left join latest l on l.tenant_id = t.id
  ),
  filtered as (
    select e.* from enriched e
    where (v_status = 'all' or e.effective_status = v_status)
      and (v_search is null or e.name ilike '%' || v_search || '%'
        or coalesce(e.phone, '') ilike '%' || v_search || '%'
        or coalesce(e.city, '') ilike '%' || v_search || '%'
        or e.id::text ilike '%' || v_search || '%')
  ),
  page_rows as (
    select f.* from filtered f
    order by f.created_at desc
    limit v_size offset ((v_page - 1) * v_size)
  )
  select jsonb_build_object(
    'page', v_page,
    'page_size', v_size,
    'total_count', (select count(*) from filtered),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'phone', p.phone, 'city', p.city,
        'status', p.status, 'effective_status', p.effective_status,
        'created_at', p.created_at,
        'admin_suspension_reason', p.admin_suspension_reason,
        'is_archived', p.is_archived, 'archived_at', p.archived_at, 'archive_reason', p.archive_reason,
        'first_subscription_at', p.first_subscription_at,
        'period_end', p.effective_period_end,
        'days_left', case when p.effective_period_end is null then null
          else floor(extract(epoch from (p.effective_period_end - now())) / 86400)::integer end,
        'latest_subscription', case when p.latest_subscription_id is null then null else jsonb_build_object(
          'id', p.latest_subscription_id, 'status', p.latest_subscription_status,
          'current_period_start', p.latest_period_start, 'current_period_end', p.latest_period_end,
          'trial_ends_at', p.latest_trial_ends_at, 'created_at', p.latest_subscription_created_at,
          'plan_name', p.latest_plan_name
        ) end
      ) order by p.created_at desc)
      from page_rows p
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;
