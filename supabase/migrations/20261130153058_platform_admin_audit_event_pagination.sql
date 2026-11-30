create or replace function private.platform_admin_list_audit_events(
  _page integer default 1,
  _page_size integer default 50,
  _search text default null,
  _tenant_id uuid default null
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
  v_total bigint;
  v_items jsonb;
begin
  if v_actor is null or not public.has_role(v_actor,'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: سجل المنصة لمالك المنصة فقط' using errcode = '42501';
  end if;

  select count(*) into v_total
  from public.audit_logs al
  left join public.tenants t on t.id = al.tenant_id
  left join auth.users u on u.id = al.actor_id
  where (_tenant_id is null or al.tenant_id = _tenant_id)
    and (
      v_search is null
      or al.action ilike '%' || v_search || '%'
      or coalesce(al.summary,'') ilike '%' || v_search || '%'
      or coalesce(t.name,'') ilike '%' || v_search || '%'
      or coalesce(u.email,'') ilike '%' || v_search || '%'
    );

  select coalesce(jsonb_agg(to_jsonb(page_rows) order by page_rows.created_at desc),'[]'::jsonb)
  into v_items
  from (
    select
      al.id, al.tenant_id, t.name as tenant_name, al.actor_id,
      u.email::text as actor_email, al.action, al.entity_type, al.entity_id,
      al.summary, al.details, al.created_at
    from public.audit_logs al
    left join public.tenants t on t.id = al.tenant_id
    left join auth.users u on u.id = al.actor_id
    where (_tenant_id is null or al.tenant_id = _tenant_id)
      and (
        v_search is null
        or al.action ilike '%' || v_search || '%'
        or coalesce(al.summary,'') ilike '%' || v_search || '%'
        or coalesce(t.name,'') ilike '%' || v_search || '%'
        or coalesce(u.email,'') ilike '%' || v_search || '%'
      )
    order by al.created_at desc
    limit v_page_size offset (v_page - 1) * v_page_size
  ) page_rows;

  return jsonb_build_object(
    'page',v_page,'page_size',v_page_size,'total_count',v_total,'items',v_items
  );
end;
$function$;

revoke all on function private.platform_admin_list_audit_events(integer,integer,text,uuid) from public,anon;
grant usage on schema private to authenticated;
grant execute on function private.platform_admin_list_audit_events(integer,integer,text,uuid) to authenticated;

create or replace function public.platform_admin_list_audit_events(
  _page integer default 1,
  _page_size integer default 50,
  _search text default null,
  _tenant_id uuid default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.platform_admin_list_audit_events(_page,_page_size,_search,_tenant_id);
$function$;

revoke all on function public.platform_admin_list_audit_events(integer,integer,text,uuid) from public,anon;
grant execute on function public.platform_admin_list_audit_events(integer,integer,text,uuid) to authenticated;
