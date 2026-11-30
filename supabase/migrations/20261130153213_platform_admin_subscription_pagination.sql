create or replace function private.platform_admin_list_subscriptions(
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
  v_page_size integer := least(greatest(coalesce(_page_size,50),1),100);
  v_search text := nullif(trim(coalesce(_search,'')),'');
  v_status text := coalesce(nullif(trim(_status),''),'all');
  v_total bigint;
  v_items jsonb;
begin
  if v_actor is null or not public.has_role(v_actor,'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: قائمة الاشتراكات لمالك المنصة فقط' using errcode = '42501';
  end if;

  select count(*) into v_total
  from public.subscriptions s
  join public.tenants t on t.id=s.tenant_id
  left join public.subscription_plans p on p.id=s.plan_id
  where (v_status='all' or s.status::text=v_status)
    and (v_search is null or t.name ilike '%'||v_search||'%' or coalesce(t.phone,'') ilike '%'||v_search||'%' or coalesce(p.name_ar,'') ilike '%'||v_search||'%');

  select coalesce(jsonb_agg(to_jsonb(page_rows) order by page_rows.created_at desc),'[]'::jsonb)
  into v_items
  from (
    select
      s.id,s.tenant_id,s.status,s.created_at,s.current_period_start,s.current_period_end,
      s.trial_ends_at,s.custom_price_egp,s.billing_period_days,s.plan_snapshot,
      jsonb_build_object('name',t.name) as tenant,
      case when p.id is null then null else jsonb_build_object(
        'id',p.id,'name_ar',p.name_ar,'price_egp',p.price_egp,'price_monthly_egp',p.price_monthly_egp
      ) end as plan
    from public.subscriptions s
    join public.tenants t on t.id=s.tenant_id
    left join public.subscription_plans p on p.id=s.plan_id
    where (v_status='all' or s.status::text=v_status)
      and (v_search is null or t.name ilike '%'||v_search||'%' or coalesce(t.phone,'') ilike '%'||v_search||'%' or coalesce(p.name_ar,'') ilike '%'||v_search||'%')
    order by s.created_at desc
    limit v_page_size offset (v_page-1)*v_page_size
  ) page_rows;

  return jsonb_build_object('page',v_page,'page_size',v_page_size,'total_count',v_total,'items',v_items);
end;
$function$;

revoke all on function private.platform_admin_list_subscriptions(integer,integer,text,text) from public,anon;
grant usage on schema private to authenticated;
grant execute on function private.platform_admin_list_subscriptions(integer,integer,text,text) to authenticated;

create or replace function public.platform_admin_list_subscriptions(
  _page integer default 1,
  _page_size integer default 50,
  _search text default null,
  _status text default 'all'
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.platform_admin_list_subscriptions(_page,_page_size,_search,_status);
$function$;

revoke all on function public.platform_admin_list_subscriptions(integer,integer,text,text) from public,anon;
grant execute on function public.platform_admin_list_subscriptions(integer,integer,text,text) to authenticated;
