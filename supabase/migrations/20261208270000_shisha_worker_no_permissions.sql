-- The shisha worker has no permissions at all: he reads the shisha queue and marks an
-- order ready, and nothing else. His membership carries an empty module list, so the
-- station's own reads and writes are opened to his role instead of to a module.
create or replace function public.is_shisha_station_member(_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  -- The shisha worker holds no module at all. The station's orders are opened to him by
  -- this role check instead of by the pos module, so his permissions stay empty.
  select exists (
    select 1 from public.memberships m
     where m.tenant_id = _tenant
       and m.user_id = auth.uid()
       and m.is_active
       and m.role = 'shisha'
  );
$function$;
revoke all on function public.is_shisha_station_member(uuid) from public, anon;
grant execute on function public.is_shisha_station_member(uuid) to authenticated;

alter policy rls_merged_orders_select on public.orders using ((((has_module(tenant_id, 'pos'::text) OR has_module(tenant_id, 'reports'::text) OR public.is_shisha_station_member(tenant_id)) AND (EXISTS ( SELECT 1
   FROM memberships m
  WHERE ((m.tenant_id = orders.tenant_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND m.is_active AND (((m.role)::text = 'owner'::text) OR (m.branch_id IS NULL) OR (m.branch_id = orders.branch_id)))))) OR platform_admin_has_operational_support_session(tenant_id) OR platform_admin_has_support_session(tenant_id)));

alter policy rls_merged_order_items_select on public.order_items using ((((has_module(tenant_id, 'pos'::text) OR has_module(tenant_id, 'reports'::text) OR public.is_shisha_station_member(tenant_id)) AND (EXISTS ( SELECT 1
   FROM (orders o
     JOIN memberships m ON ((m.tenant_id = o.tenant_id)))
  WHERE ((o.id = order_items.order_id) AND (o.tenant_id = order_items.tenant_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND m.is_active AND (((m.role)::text = 'owner'::text) OR (m.branch_id IS NULL) OR (m.branch_id = o.branch_id)))))) OR platform_admin_has_operational_support_session(tenant_id) OR platform_admin_has_support_session(tenant_id)));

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
     and not (public.has_module(v_tenant, 'pos') or public.is_shisha_station_member(v_tenant)) then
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
         and (public.has_module(v_tenant, 'pos') or public.is_shisha_station_member(v_tenant))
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
    WHEN 'shisha' THEN ARRAY[]::text[]
    WHEN 'captain' THEN ARRAY['pos']
    WHEN 'inventory_manager' THEN ARRAY['dashboard','inventory','suppliers']
  END
$function$
;
