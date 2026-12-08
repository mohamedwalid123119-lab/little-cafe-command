-- The cafe owner could not create or edit a shisha worker from his own employees screen.
--
-- That screen calls the tenant-user-admin edge function, and the copy deployed on the
-- project is older than this repository: its role map stops at captain, so a shisha hire
-- comes back «راجع الاسم وكلمة المرور والوظيفة» and no account is made. The repository
-- copy already knows the role (b868f02, 54dcc29); only the deployed function needs
-- replacing, and that needs a Supabase access token this work does not have.
--
-- Until that deploy happens, this function lets the owner's screen finish the change it
-- already started: create the account on a role the deployed function accepts, then set
-- the real role here. It is the client-callable twin of owner_update_employee_membership,
-- with one difference that makes it safe to expose: the actor comes from auth.uid(), never
-- from a parameter, so an owner cannot act as another owner. Every other guard is the same
-- (owner of this cafe only, a reason, a known role, known permissions, an active branch of
-- this cafe, never the owner's own membership), and the change is audited.
--
-- Once tenant-user-admin is redeployed with the shisha role, the app's first call succeeds
-- and this function is simply never reached.

create or replace function public.owner_update_employee_access(
  _tenant uuid,
  _membership uuid,
  _role text,
  _branch uuid,
  _modules text[],
  _is_active boolean,
  _reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_before public.memberships%rowtype;
  v_after public.memberships%rowtype;
begin
  if v_actor is null or not exists (
    select 1 from public.memberships owner_membership
    where owner_membership.tenant_id = _tenant
      and owner_membership.user_id = v_actor
      and owner_membership.role = 'owner'
      and owner_membership.is_active = true
  ) then
    raise exception 'إدارة الموظفين متاحة لمالك الكافيه فقط';
  end if;

  if _reason is null or char_length(btrim(_reason)) < 5 then
    raise exception 'سبب الإجراء مطلوب';
  end if;

  if _role is null or _role not in ('manager','cashier','barista','shisha','captain','inventory_manager') then
    raise exception 'وظيفة الموظف غير صحيحة';
  end if;

  if _modules is null or exists (
    select 1 from unnest(_modules) as module_key
    where module_key not in (
      'dashboard','pos','products','menu','recipes','cost','inventory',
      'purchasing','suppliers','expenses','reports','employees','settings',
      'multi_branch','qr_menu','advanced_analytics'
    )
  ) then
    raise exception 'توجد صلاحية غير معروفة';
  end if;

  if _branch is null or not exists (
    select 1 from public.branches b
    where b.id = _branch and b.tenant_id = _tenant and b.is_active = true
  ) then
    raise exception 'يجب اختيار فرع نشط تابع لهذا الكافيه';
  end if;

  select * into v_before
  from public.memberships
  where id = _membership and tenant_id = _tenant
  for update;

  if not found then
    raise exception 'الموظف غير موجود';
  end if;

  if v_before.role = 'owner' or v_before.user_id = v_actor then
    raise exception 'لا يمكن تعديل حساب المالك';
  end if;

  update public.memberships
  set role = _role::public.tenant_role,
      branch_id = _branch,
      modules = _modules,
      is_active = coalesce(_is_active, v_before.is_active),
      updated_at = now()
  where id = _membership and tenant_id = _tenant
  returning * into v_after;

  insert into public.audit_logs(
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  ) values (
    _tenant, v_actor, 'tenant_owner.employee_access_set', 'membership', _membership,
    'ضبط وظيفة موظف وصلاحياته من شاشة الموظفين',
    jsonb_build_object(
      'reason', btrim(_reason),
      'before', jsonb_build_object('role', v_before.role, 'branch_id', v_before.branch_id, 'modules', v_before.modules, 'is_active', v_before.is_active),
      'after', jsonb_build_object('role', v_after.role, 'branch_id', v_after.branch_id, 'modules', v_after.modules, 'is_active', v_after.is_active)
    )
  );

  return jsonb_build_object(
    'membership_id', v_after.id,
    'role', v_after.role,
    'branch_id', v_after.branch_id,
    'modules', v_after.modules,
    'is_active', v_after.is_active
  );
end;
$function$;

revoke all on function public.owner_update_employee_access(uuid,uuid,text,uuid,text[],boolean,text) from public, anon;
grant execute on function public.owner_update_employee_access(uuid,uuid,text,uuid,text[],boolean,text) to authenticated;
