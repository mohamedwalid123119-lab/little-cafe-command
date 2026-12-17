-- Which cafes are actually working: last order, orders in the window, and whether
-- the cafe has gone quiet. One row per cafe so the directory can show it.

begin;

create or replace function public.platform_admin_tenant_activity(_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_actor uuid := auth.uid();
  v_days integer := least(greatest(coalesce(_days, 30), 1), 365);
  v_out jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(r) order by r.name), '[]'::jsonb)
  into v_out
  from (
    select
      t.id as tenant_id,
      t.name,
      (select max(o.created_at) from public.orders o where o.tenant_id = t.id) as last_activity,
      (select count(*) from public.orders o where o.tenant_id = t.id and o.created_at >= now() - make_interval(days => v_days)) as orders_in_window,
      (select count(*) from public.orders o where o.tenant_id = t.id and o.status = 'completed' and o.created_at >= now() - make_interval(days => v_days)) as completed_in_window
    from public.tenants t
    where coalesce(t.is_archived, false) = false
  ) r;

  return v_out;
end;
$function$;

revoke all on function public.platform_admin_tenant_activity(integer) from public, anon;
grant execute on function public.platform_admin_tenant_activity(integer) to authenticated;

commit;
