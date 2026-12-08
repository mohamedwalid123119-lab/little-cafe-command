-- Let the shisha worker do the shisha station's own work: mark a shisha order ready,
-- print its ticket, and be assignable from the owner's employees screen.
CREATE OR REPLACE FUNCTION public.mark_shisha_order_ready(_order uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_status text;
  v_shisha_status text;
begin
  if v_uid is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;

  select o.tenant_id, o.branch_id, o.status, o.shisha_status
    into v_tenant, v_branch, v_status, v_shisha_status
    from public.orders o
   where o.id = _order and o.deleted_at is null
     for update;
  if not found then raise exception 'الطلب غير موجود'; end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1 from public.memberships m
        where m.tenant_id = v_tenant
          and m.user_id = v_uid
          and m.is_active
          and m.role::text in ('owner', 'manager', 'barista', 'shisha')
          and (m.role::text = 'owner' or m.branch_id is null or m.branch_id = v_branch)
     ) then
    raise exception 'ليس لديك صلاحية تحديث تحضير الشيشة';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_status <> 'pending' or v_shisha_status is null then
    raise exception 'لا توجد أصناف شيشة على هذا الطلب';
  end if;

  update public.orders
     set shisha_status = 'ready', shisha_ready_at = now(), updated_at = now()
   where id = _order;

  insert into public.order_events(tenant_id, branch_id, order_id, actor_id, event_type, details)
  values (v_tenant, v_branch, _order, v_uid, 'shisha_preparation_status_changed',
    jsonb_build_object('from', v_shisha_status, 'to', 'ready'));

  return 'ready';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.record_order_print(_order uuid, _print_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_status text;
  v_payment_status text;
  v_barista_status text;
  v_shisha_status text;
  v_order_number bigint;
  v_count integer;
begin
  if v_uid is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;
  if _print_kind is null or _print_kind not in ('receipt', 'barista_ticket', 'shisha_ticket') then
    raise exception 'نوع الطباعة غير صحيح';
  end if;
  select o.tenant_id, o.branch_id, o.status, o.payment_status, o.barista_status, o.shisha_status, o.order_number
  into v_tenant, v_branch, v_status, v_payment_status, v_barista_status, v_shisha_status, v_order_number
  from public.orders o where o.id = _order and o.deleted_at is null;
  if not found then raise exception 'الطلب غير موجود أو محذوف'; end if;
  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1 from public.memberships m
       where m.tenant_id = v_tenant and m.user_id = v_uid and m.is_active
         and ((_print_kind = 'receipt' and m.role::text in ('owner', 'manager', 'cashier'))
           or (_print_kind = 'barista_ticket' and m.role::text in ('owner', 'manager', 'cashier', 'barista'))
           or (_print_kind = 'shisha_ticket' and m.role::text in ('owner', 'manager', 'barista', 'shisha')))
         and public.has_module(v_tenant, 'pos')
         and (m.role::text = 'owner' or m.branch_id is null or m.branch_id = v_branch)
     ) then raise exception 'ليس لديك صلاحية طباعة مستندات هذا الطلب'; end if;
  if _print_kind = 'receipt' and (v_payment_status <> 'paid' or v_status in ('cancelled', 'refunded')) then
    raise exception 'لا يمكن طباعة فاتورة تحصيل قبل إتمام الدفع';
  end if;
  if _print_kind = 'barista_ticket' and (v_status <> 'pending' or v_barista_status not in ('sent', 'accepted')) then
    raise exception 'تذكرة التحضير متاحة للطلبات المرسلة للباريستا فقط';
  end if;
  if _print_kind = 'shisha_ticket' and (v_status <> 'pending' or v_shisha_status is null) then
    raise exception 'تذكرة الشيشة متاحة للطلبات التي بها أصناف شيشة فقط';
  end if;
  insert into public.order_events(tenant_id, branch_id, order_id, actor_id, event_type, details)
  values (v_tenant, v_branch, _order, v_uid, 'order_print_requested',
    jsonb_build_object('print_kind', _print_kind, 'order_number', v_order_number));
  select count(*)::integer into v_count from public.order_events e
  where e.tenant_id = v_tenant and e.branch_id = v_branch and e.order_id = _order
    and e.event_type = 'order_print_requested' and e.details->>'print_kind' = _print_kind;
  return v_count;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_update_employee_membership(_tenant uuid, _membership uuid, _role text, _branch uuid, _modules text[], _is_active boolean, _actor uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  if _role not in ('manager','cashier','barista','shisha','captain','inventory_manager') then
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
      'before', jsonb_build_object(
        'role', v_before.role,
        'branch_id', v_before.branch_id,
        'modules', v_before.modules,
        'is_active', v_before.is_active
      ),
      'after', jsonb_build_object(
        'role', v_after.role,
        'branch_id', v_after.branch_id,
        'modules', v_after.modules,
        'is_active', v_after.is_active
      )
    )
  );

  return to_jsonb(v_after);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.role_default_modules(_role tenant_role)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE _role
    WHEN 'owner' THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','suppliers','expenses','reports','employees','settings']
    WHEN 'manager' THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','suppliers','expenses','reports']
    WHEN 'cashier' THEN ARRAY['pos']
    WHEN 'barista' THEN ARRAY['pos']
    WHEN 'shisha' THEN ARRAY['pos']
    WHEN 'captain' THEN ARRAY['pos']
    WHEN 'inventory_manager' THEN ARRAY['dashboard','inventory','suppliers']
  END
$function$
;
