create or replace function public.owner_update_employee_membership(
  _tenant uuid,
  _membership uuid,
  _role text,
  _branch uuid,
  _modules text[],
  _is_active boolean,
  _actor uuid,
  _reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_before public.memberships%rowtype;
  v_after public.memberships%rowtype;
begin
  if _actor is null or not exists (
    select 1 from public.memberships owner_membership
    where owner_membership.tenant_id = _tenant
      and owner_membership.user_id = _actor
      and owner_membership.role = 'owner'
      and owner_membership.is_active = true
  ) then
    raise exception 'إدارة الموظفين متاحة لمالك الكافيه فقط';
  end if;

  if _reason is null or char_length(btrim(_reason)) < 5 then
    raise exception 'سبب الإجراء مطلوب';
  end if;
  if _role not in ('manager','cashier','barista','captain','inventory_manager') then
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
  if not found then raise exception 'الموظف غير موجود'; end if;
  if v_before.role = 'owner' or v_before.user_id = _actor then
    raise exception 'لا يمكن تعديل حساب المالك';
  end if;

  update public.memberships
  set role = _role::public.tenant_role,
      branch_id = _branch,
      modules = _modules,
      is_active = _is_active,
      updated_at = now()
  where id = _membership and tenant_id = _tenant
  returning * into v_after;

  insert into public.audit_logs(
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  ) values (
    _tenant, _actor, 'tenant_owner.employee_updated', 'membership', _membership,
    'تعديل صلاحيات أو حالة موظف',
    jsonb_build_object(
      'reason', btrim(_reason),
      'before', jsonb_build_object('role', v_before.role, 'branch_id', v_before.branch_id, 'modules', v_before.modules, 'is_active', v_before.is_active),
      'after', jsonb_build_object('role', v_after.role, 'branch_id', v_after.branch_id, 'modules', v_after.modules, 'is_active', v_after.is_active)
    )
  );
  return to_jsonb(v_after);
end;
$function$;

revoke all on function public.owner_update_employee_membership(uuid,uuid,text,uuid,text[],boolean,uuid,text) from public, anon, authenticated;
grant execute on function public.owner_update_employee_membership(uuid,uuid,text,uuid,text[],boolean,uuid,text) to service_role;
