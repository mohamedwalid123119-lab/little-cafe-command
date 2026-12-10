-- Bookkeeping repair: the complete_paid_order function was applied to production
-- by hand on 2026-12-09 (the till and the barista station call it there today),
-- but schema_migrations has no row for version 20261209120000. Re-running that
-- migration is harmless - it is create or replace - but a no-op run still leaves
-- the history row missing, so the gap would survive every future replay.
--
-- This records the row exactly once, and only where the function already exists:
--   * on production the row is inserted and the history matches reality;
--   * on a database that has not applied 20261209120000 yet nothing happens, and
--     that migration is left to apply through the normal path;
--   * on a database without a supabase_migrations schema at all it does nothing.
-- It creates no objects, changes no data and is safe to run repeatedly.
do $repair$
begin
  if to_regclass('supabase_migrations.schema_migrations') is null then
    return;
  end if;

  if exists (
    select 1 from supabase_migrations.schema_migrations where version = '20261209120000'
  ) then
    return;
  end if;

  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'complete_paid_order'
  ) then
    return;
  end if;

  insert into supabase_migrations.schema_migrations (version, name, statements, created_by)
  values (
    '20261209120000',
    'complete_paid_order',
    array[$applied$-- A paid order needs a real exit to 'completed'.
--
-- This cafe collects payment at the till first. pay_order only completes an order
-- that is already accepted and ready at the moment of payment, and
-- set_barista_preparation_status never touches status, so an order paid before
-- preparation stays 'pending' for ever: pay_order refuses it (already paid),
-- pay_table_orders only takes unpaid ones, and the barista queue is every pending
-- order with barista_status sent or accepted. Order 80 on the king is one of 31
-- such rows in the live data.
--
-- complete_paid_order is the missing exit: someone confirms the order was handed
-- over. It changes the order status only. No money, no stock, no cash session and
-- no barista flags are touched, so it cannot move a figure or a cost, and calling
-- it twice is harmless.
create or replace function public.complete_paid_order(_order uuid)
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
  v_payment_status text;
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
    o.payment_status,
    o.barista_status,
    o.barista_preparation_status
  into
    v_tenant,
    v_branch,
    v_status,
    v_payment_status,
    v_barista_status,
    v_preparation_status
  from public.orders o
  where o.id = _order
    and o.deleted_at is null
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  -- Already delivered: quiet no-op, so a double tap or a stale card cannot error.
  if v_status = 'completed' then
    return 'completed';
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
    raise exception 'ليس لديك صلاحية تسليم هذا الطلب';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_status <> 'pending' then
    raise exception 'لا يمكن تسليم طلب في حالته الحالية';
  end if;

  if v_payment_status is distinct from 'paid' then
    raise exception 'الطلب غير محصّل؛ حصّله من نقطة البيع أولاً';
  end if;

  update public.orders
  set status = 'completed',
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
    'order_completed',
    jsonb_build_object(
      'from', v_status,
      'payment_status', v_payment_status,
      'barista_status', v_barista_status,
      'preparation_status', v_preparation_status
    )
  );

  return 'completed';
end;
$function$;

revoke execute on function public.complete_paid_order(uuid) from public, anon;
grant execute on function public.complete_paid_order(uuid) to authenticated;
$applied$]::text[],
    'repair-20261210'
  );
end
$repair$;
