create or replace function private.platform_admin_list_tenant_members(_tenant_id uuid)
returns table (
  membership_id uuid,user_id uuid,email text,display_name text,phone text,
  role public.tenant_role,branch_id uuid,branch_name text,modules text[],
  is_active boolean,created_at timestamptz,last_sign_in_at timestamptz
)
language plpgsql stable security definer set search_path=''
as $function$
declare v_actor uuid:=auth.uid();
begin
  if v_actor is null or not public.has_role(v_actor,'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: إدارة مستخدمي الكافيهات لمالك المنصة فقط' using errcode='42501';
  end if;
  if not exists(select 1 from public.tenants where id=_tenant_id) then raise exception 'الكافيه غير موجود'; end if;
  return query
  select m.id,m.user_id,
    case when u.raw_user_meta_data ? 'phone_login' then null else u.email::text end,
    coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.raw_user_meta_data->>'name',''),nullif(u.raw_user_meta_data->>'display_name','')),
    coalesce(nullif(u.raw_user_meta_data->>'phone_login',''),nullif(u.phone,'')),
    m.role,m.branch_id,b.name,m.modules,m.is_active,m.created_at,u.last_sign_in_at
  from public.memberships m join auth.users u on u.id=m.user_id
  left join public.branches b on b.id=m.branch_id and b.tenant_id=m.tenant_id
  where m.tenant_id=_tenant_id
  order by case m.role when 'owner'::public.tenant_role then 1 when 'manager'::public.tenant_role then 2 when 'inventory_manager'::public.tenant_role then 3 when 'cashier'::public.tenant_role then 4 else 5 end,m.created_at;
end;
$function$;

drop function if exists public.platform_admin_list_tenant_members(uuid);
create function public.platform_admin_list_tenant_members(_tenant_id uuid)
returns table (
  membership_id uuid,user_id uuid,email text,display_name text,phone text,
  role public.tenant_role,branch_id uuid,branch_name text,modules text[],
  is_active boolean,created_at timestamptz,last_sign_in_at timestamptz
)
language sql stable security invoker set search_path=''
as $function$ select * from private.platform_admin_list_tenant_members(_tenant_id); $function$;

revoke all on function private.platform_admin_list_tenant_members(uuid) from public,anon;
grant usage on schema private to authenticated;
grant execute on function private.platform_admin_list_tenant_members(uuid) to authenticated;
revoke all on function public.platform_admin_list_tenant_members(uuid) from public,anon;
grant execute on function public.platform_admin_list_tenant_members(uuid) to authenticated;

create or replace function private.platform_admin_update_tenant_member(
  _membership_id uuid,_role public.tenant_role,_branch_id uuid,_modules text[],_is_active boolean,_reason text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid:=auth.uid(); v_membership public.memberships%rowtype; v_before jsonb; v_after jsonb;
  v_allowed_modules constant text[]:=array['dashboard','pos','products','recipes','cost','inventory','purchasing','suppliers','expenses','reports','employees','settings','multi_branch','qr_menu','advanced_analytics'];
begin
  if v_actor is null or not public.has_role(v_actor,'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: تعديل مستخدمي الكافيهات لمالك المنصة فقط' using errcode='42501';
  end if;
  if _role is null or _is_active is null then raise exception 'الدور وحالة العضوية مطلوبان'; end if;
  if nullif(trim(_reason),'') is null or char_length(trim(_reason)) not between 5 and 1000 then raise exception 'سبب التعديل يجب أن يكون من 5 إلى 1000 حرف'; end if;
  select * into v_membership from public.memberships where id=_membership_id for update;
  if not found then raise exception 'عضوية المستخدم غير موجودة'; end if;
  if _branch_id is not null and not exists(select 1 from public.branches b where b.id=_branch_id and b.tenant_id=v_membership.tenant_id) then raise exception 'الفرع المحدد لا يتبع هذا الكافيه'; end if;
  if exists(select 1 from unnest(coalesce(_modules,public.role_default_modules(_role))) x where x is null or not (x=any(v_allowed_modules))) then raise exception 'تحتوي الصلاحيات على وحدة غير معروفة'; end if;
  if v_membership.role='owner'::public.tenant_role and v_membership.is_active and (_role<>'owner'::public.tenant_role or not _is_active)
    and (select count(*) from public.memberships m where m.tenant_id=v_membership.tenant_id and m.role='owner'::public.tenant_role and m.is_active)<=1
  then raise exception 'لا يمكن تعطيل أو تخفيض صلاحية آخر مالك نشط للكافيه'; end if;
  v_before:=jsonb_build_object('user_id',v_membership.user_id,'role',v_membership.role,'branch_id',v_membership.branch_id,'modules',v_membership.modules,'is_active',v_membership.is_active);
  update public.memberships set role=_role,branch_id=_branch_id,modules=coalesce(_modules,public.role_default_modules(_role)),is_active=_is_active,updated_at=now()
  where id=_membership_id
  returning jsonb_build_object('user_id',user_id,'role',role,'branch_id',branch_id,'modules',modules,'is_active',is_active) into v_after;
  insert into public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  values(v_membership.tenant_id,v_actor,'platform_admin.membership_updated','membership',_membership_id,'تعديل عضوية مستخدم بواسطة إدارة المنصة',jsonb_build_object('reason',trim(_reason),'before',v_before,'after',v_after));
  return _membership_id;
end;
$function$;

drop function if exists public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text);
create function public.platform_admin_update_tenant_member(_membership_id uuid,_role public.tenant_role,_branch_id uuid,_modules text[],_is_active boolean,_reason text)
returns uuid language sql security invoker set search_path=''
as $function$ select private.platform_admin_update_tenant_member(_membership_id,_role,_branch_id,_modules,_is_active,_reason); $function$;

revoke all on function private.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text) from public,anon;
grant execute on function private.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text) to authenticated;
revoke all on function public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text) from public,anon;
grant execute on function public.platform_admin_update_tenant_member(uuid,public.tenant_role,uuid,text[],boolean,text) to authenticated;
