-- The barista makes the drink and presses one button: «جاهز».
-- Today the station has to accept the order and then mark it ready, and the ready
-- step (set_barista_preparation_status) requires an UNPAID order. This cafe collects
-- payment before the order reaches the barista, so «جاهز» failed on every real order
-- with «لا يمكن إنهاء تحضير هذا الطلب في حالته الحالية».
--
-- mark_barista_order_ready does the whole move in one call: accept the order when it
-- is still 'sent', then mark it ready. Payment is not part of the condition; the order
-- only has to be open. The two updates are separate statements because the
-- trg_sync_barista_preparation_status trigger rewrites preparation_status to
-- 'preparing' whenever barista_status changes.
create or replace function public.mark_barista_order_ready(_order uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_status text;
  v_barista_status text;
  v_preparation_status text;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select
    o.tenant_id,
    o.branch_id,
    o.status,
    o.barista_status,
    o.barista_preparation_status
  into
    v_tenant,
    v_branch,
    v_status,
    v_barista_status,
    v_preparation_status
  from public.orders o
  where o.id = _order
    and o.deleted_at is null
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1
       from public.memberships m
       where m.tenant_id = v_tenant
         and m.user_id = v_uid
         and m.is_active
         and m.role::text in ('owner', 'manager', 'cashier', 'barista')
         and (
           m.role::text = 'owner'
           or m.branch_id is null
           or m.branch_id = v_branch
         )
     ) then
    raise exception 'ليس لديك صلاحية تحديث حالة التحضير';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_status <> 'pending' or v_barista_status not in ('sent', 'accepted') then
    raise exception 'لا يمكن إنهاء تحضير هذا الطلب في حالته الحالية';
  end if;

  if v_barista_status = 'sent' then
    update public.orders
    set barista_status = 'accepted',
        barista_responded_at = now(),
        updated_at = now()
    where id = _order;
  end if;

  update public.orders
  set barista_preparation_status = 'ready',
      barista_preparation_updated_at = now(),
      updated_at = now()
  where id = _order;

  insert into public.order_events (
    tenant_id,
    branch_id,
    order_id,
    actor_id,
    event_type,
    details
  )
  values (
    v_tenant,
    v_branch,
    _order,
    v_uid,
    'barista_preparation_status_changed',
    jsonb_build_object(
      'from', v_preparation_status,
      'to', 'ready',
      'accepted_from', case when v_barista_status = 'sent' then 'sent' else null end
    )
  );

  return 'ready';
end;
$function$;

revoke execute on function public.mark_barista_order_ready(uuid) from public, anon;
grant execute on function public.mark_barista_order_ready(uuid) to authenticated;
