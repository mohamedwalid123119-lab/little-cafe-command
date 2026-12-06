begin;

-- Expense methods must match the values exposed by the UI.
alter table public.expenses drop constraint if exists expenses_payment_method_check;
alter table public.expenses
  add constraint expenses_payment_method_check
  check (payment_method = any (array['cash','card','wallet','bank_transfer','instapay','other']::text[]));

-- One source of truth for the expected cash drawer balance.
create or replace function public.recalculate_cash_session_expected_balance(_session uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if _session is null then
    return;
  end if;

  update public.cash_sessions cs
  set expected_balance =
    cs.opening_balance
    + coalesce((
        select sum(o.total)
        from public.orders o
        where o.cash_session_id = cs.id
          and o.tenant_id = cs.tenant_id
          and o.branch_id = cs.branch_id
          and o.payment_method = 'cash'
          and o.payment_status in ('paid', 'refunded')
          and (o.status not in ('cancelled', 'refunded') or o.payment_status = 'refunded')
          and o.deleted_at is null
      ), 0)
    - coalesce((
        select sum(o.total)
        from public.orders o
        where o.cash_session_id = cs.id
          and o.tenant_id = cs.tenant_id
          and o.branch_id = cs.branch_id
          and o.payment_method = 'cash'
          and o.payment_status = 'refunded'
          and o.deleted_at is null
      ), 0)
    + coalesce((
        select sum(cm.amount)
        from public.cash_movements cm
        where cm.cash_session_id = cs.id
          and cm.tenant_id = cs.tenant_id
          and cm.branch_id = cs.branch_id
          and cm.movement_type = 'deposit'
      ), 0)
    - coalesce((
        select sum(cm.amount)
        from public.cash_movements cm
        where cm.cash_session_id = cs.id
          and cm.tenant_id = cs.tenant_id
          and cm.branch_id = cs.branch_id
          and cm.movement_type = 'withdrawal'
      ), 0)
  where cs.id = _session
    and cs.status = 'open';
end;
$function$;

create or replace function public.refresh_cash_session_expected_balance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    perform public.recalculate_cash_session_expected_balance(old.cash_session_id);
    return old;
  end if;

  perform public.recalculate_cash_session_expected_balance(new.cash_session_id);

  if tg_op = 'UPDATE' and old.cash_session_id is distinct from new.cash_session_id then
    perform public.recalculate_cash_session_expected_balance(old.cash_session_id);
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_cash_movements_refresh_expected on public.cash_movements;
create trigger trg_cash_movements_refresh_expected
after insert or update or delete on public.cash_movements
for each row execute function public.refresh_cash_session_expected_balance();

drop trigger if exists trg_orders_refresh_cash_expected on public.orders;
create trigger trg_orders_refresh_cash_expected
after insert or update of status, payment_status, payment_method, cash_session_id, total, deleted_at
on public.orders
for each row execute function public.refresh_cash_session_expected_balance();

create or replace function public.cash_session_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.status = 'closed' then
    raise exception 'الوردية مغلقة ولا يمكن تعديلها';
  end if;

  new.tenant_id := old.tenant_id;
  new.branch_id := old.branch_id;
  new.opened_by := old.opened_by;
  new.opened_at := old.opened_at;
  new.opening_balance := old.opening_balance;

  new.expected_balance :=
    old.opening_balance
    + coalesce((
        select sum(o.total)
        from public.orders o
        where o.cash_session_id = old.id
          and o.tenant_id = old.tenant_id
          and o.branch_id = old.branch_id
          and o.payment_method = 'cash'
          and o.payment_status in ('paid', 'refunded')
          and (o.status not in ('cancelled', 'refunded') or o.payment_status = 'refunded')
          and o.deleted_at is null
      ), 0)
    - coalesce((
        select sum(o.total)
        from public.orders o
        where o.cash_session_id = old.id
          and o.tenant_id = old.tenant_id
          and o.branch_id = old.branch_id
          and o.payment_method = 'cash'
          and o.payment_status = 'refunded'
          and o.deleted_at is null
      ), 0)
    + coalesce((
        select sum(cm.amount)
        from public.cash_movements cm
        where cm.cash_session_id = old.id
          and cm.tenant_id = old.tenant_id
          and cm.branch_id = old.branch_id
          and cm.movement_type = 'deposit'
      ), 0)
    - coalesce((
        select sum(cm.amount)
        from public.cash_movements cm
        where cm.cash_session_id = old.id
          and cm.tenant_id = old.tenant_id
          and cm.branch_id = old.branch_id
          and cm.movement_type = 'withdrawal'
      ), 0);

  if new.status = 'closed' then
    if new.closing_balance is null or new.closing_balance < 0 then
      raise exception 'يجب إدخال رصيد إغلاق صحيح';
    end if;
    new.closed_by := auth.uid();
    new.closed_at := now();
  else
    new.closing_balance := null;
    new.closed_by := null;
    new.closed_at := null;
  end if;

  return new;
end;
$function$;

update public.cash_sessions cs
set expected_balance =
  cs.opening_balance
  + coalesce((
      select sum(o.total) from public.orders o
      where o.cash_session_id = cs.id and o.tenant_id = cs.tenant_id
        and o.branch_id = cs.branch_id and o.payment_method = 'cash'
        and o.payment_status in ('paid','refunded')
        and (o.status not in ('cancelled','refunded') or o.payment_status = 'refunded')
        and o.deleted_at is null
    ), 0)
  - coalesce((
      select sum(o.total) from public.orders o
      where o.cash_session_id = cs.id and o.tenant_id = cs.tenant_id
        and o.branch_id = cs.branch_id and o.payment_method = 'cash'
        and o.payment_status = 'refunded' and o.deleted_at is null
    ), 0)
  + coalesce((
      select sum(cm.amount) from public.cash_movements cm
      where cm.cash_session_id = cs.id and cm.tenant_id = cs.tenant_id
        and cm.branch_id = cs.branch_id and cm.movement_type = 'deposit'
    ), 0)
  - coalesce((
      select sum(cm.amount) from public.cash_movements cm
      where cm.cash_session_id = cs.id and cm.tenant_id = cs.tenant_id
        and cm.branch_id = cs.branch_id and cm.movement_type = 'withdrawal'
    ), 0)
where cs.status = 'open';

-- Paid orders count as sales even while the barista is still preparing them.
do $migration$
declare
  v_oid oid;
  v_definition text;
begin
  select p.oid into v_oid
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'period_kpis'
  order by p.oid limit 1;
  if v_oid is not null then
    v_definition := pg_get_functiondef(v_oid);
    v_definition := replace(v_definition,
      'o.status = ''completed''',
      'o.payment_status = ''paid'' AND o.status NOT IN (''cancelled'', ''refunded'')');
    execute v_definition;
  end if;

  select p.oid into v_oid
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'dashboard_overview'
  order by p.oid limit 1;
  if v_oid is not null then
    v_definition := pg_get_functiondef(v_oid);
    v_definition := replace(v_definition,
      'o.status = ''completed''',
      'o.payment_status = ''paid'' AND o.status NOT IN (''cancelled'', ''refunded'')');
    v_definition := replace(v_definition,
      'status = ''completed''',
      'payment_status = ''paid'' AND status NOT IN (''cancelled'', ''refunded'')');
    execute v_definition;
  end if;

  select p.oid into v_oid
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'detailed_profit_report'
  order by p.oid limit 1;
  if v_oid is not null then
    v_definition := pg_get_functiondef(v_oid);
    v_definition := replace(v_definition,
      'where status = ''completed''',
      'where payment_status = ''paid'' and status not in (''cancelled'', ''refunded'')');
    execute v_definition;
  end if;
end;
$migration$;

-- Remove the barista acceptance state. Preparation starts directly from the queue.
create or replace function public.sync_barista_preparation_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    new.barista_preparation_status := case
      when new.barista_status = 'sent' then 'queued'
      when new.barista_status = 'rejected' then 'rejected'
      else 'not_required'
    end;
    new.barista_preparation_updated_at := now();
  elsif new.barista_status is distinct from old.barista_status then
    if not (old.barista_status = 'accepted' and new.barista_status = 'sent') then
      new.barista_preparation_status := case
        when new.barista_status = 'sent' then 'queued'
        when new.barista_status = 'rejected' then 'rejected'
        else 'not_required'
      end;
      new.barista_preparation_updated_at := now();
    end if;
  end if;
  return new;
end;
$function$;

alter table public.orders drop constraint if exists orders_barista_status_check;
update public.orders set barista_status = 'sent' where barista_status = 'accepted';
alter table public.orders
  add constraint orders_barista_status_check
  check (barista_status = any (array['not_sent','sent','rejected']::text[]));

create or replace function public.start_barista_preparation(_order uuid)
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

  select o.tenant_id, o.branch_id, o.status, o.barista_status, o.barista_preparation_status
  into v_tenant, v_branch, v_status, v_barista_status, v_preparation_status
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1 from public.memberships m
       where m.tenant_id = v_tenant and m.user_id = v_uid
         and m.is_active and m.role::text = 'barista'
         and (m.branch_id is null or m.branch_id = v_branch)
     ) then
    raise exception 'ليس لديك صلاحية بدء تحضير هذا الطلب';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_status <> 'pending' or v_barista_status <> 'sent' or v_preparation_status <> 'queued' then
    raise exception 'الطلب لم يعد في قائمة الانتظار';
  end if;

  update public.orders
  set barista_preparation_status = 'preparing',
      barista_preparation_updated_at = now(),
      updated_at = now()
  where id = _order;

  insert into public.order_events (tenant_id, branch_id, order_id, actor_id, event_type, details)
  values (v_tenant, v_branch, _order, v_uid, 'barista_preparation_status_changed',
    jsonb_build_object('from', 'queued', 'to', 'preparing'));

  return 'preparing';
end;
$function$;

revoke all on function public.start_barista_preparation(uuid) from public, anon;
grant execute on function public.start_barista_preparation(uuid) to authenticated;

do $migration$
declare
  v_definition text;
begin
  select pg_get_functiondef('public.pay_order(uuid,text)'::regprocedure) into v_definition;
  v_definition := replace(v_definition,
    'when v_order.barista_status = ''accepted'' and v_order.barista_preparation_status = ''ready'' then ''completed''',
    'when v_order.barista_preparation_status = ''ready'' then ''completed''');
  execute v_definition;

  select pg_get_functiondef('public.set_barista_preparation_status(uuid,text)'::regprocedure) into v_definition;
  v_definition := replace(v_definition,
    'or v_barista_status <> ''accepted''',
    'or v_barista_status <> ''sent''');
  execute v_definition;

  select pg_get_functiondef('public.record_order_print(uuid,text)'::regprocedure) into v_definition;
  v_definition := replace(v_definition,
    'v_barista_status not in (''sent'', ''accepted'')',
    'v_barista_status <> ''sent''');
  execute v_definition;

  select pg_get_functiondef('public.soft_delete_order(uuid,text)'::regprocedure) into v_definition;
  v_definition := replace(v_definition,
    'IF v_order.barista_status = ''accepted'' THEN',
    'IF v_order.barista_preparation_status IN (''preparing'', ''ready'') THEN');
  execute v_definition;
end;
$migration$;

drop function if exists public.respond_to_barista_order(uuid, text, text);

-- Existing staff without a branch are assigned to their cafe's main active branch.
update public.memberships m
set branch_id = (
  select b.id from public.branches b
  where b.tenant_id = m.tenant_id and b.is_active
  order by b.is_main desc, b.created_at asc
  limit 1
)
where m.role::text <> 'owner'
  and m.branch_id is null
  and exists (select 1 from public.branches b where b.tenant_id = m.tenant_id and b.is_active);

-- Atomic employee permission/branch update plus audit record. Called only by the service-role edge function.
create or replace function public.update_tenant_employee_access(
  _tenant uuid,
  _membership uuid,
  _actor uuid,
  _role text,
  _branch uuid,
  _modules text[],
  _is_active boolean,
  _reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_member public.memberships%rowtype;
  v_modules text[] := coalesce(_modules, array[]::text[]);
begin
  if _tenant is null or _membership is null or _actor is null then
    raise exception 'بيانات تعديل الموظف غير مكتملة';
  end if;
  if coalesce(char_length(trim(_reason)), 0) < 5 then
    raise exception 'اكتب سبب التعديل من 5 أحرف على الأقل';
  end if;
  if _role not in ('manager','cashier','barista','captain','inventory_manager') then
    raise exception 'الوظيفة المحددة غير صحيحة';
  end if;
  if _branch is null or not exists (
    select 1 from public.branches b
    where b.id = _branch and b.tenant_id = _tenant and b.is_active
  ) then
    raise exception 'اختر فرعًا نشطًا تابعًا لهذا الكافيه';
  end if;
  if exists (
    select 1 from unnest(v_modules) as x(module_key)
    where x.module_key <> all (array[
      'dashboard','pos','products','menu','recipes','cost','inventory','purchasing',
      'suppliers','expenses','reports','employees','settings','multi_branch','qr_menu','advanced_analytics'
    ]::text[])
  ) then
    raise exception 'توجد صلاحية غير معروفة';
  end if;
  if not exists (
    select 1 from public.memberships owner_membership
    where owner_membership.tenant_id = _tenant
      and owner_membership.user_id = _actor
      and owner_membership.role::text = 'owner'
      and owner_membership.is_active
  ) then
    raise exception 'إدارة الموظفين متاحة لمالك الكافيه فقط';
  end if;

  select * into v_member
  from public.memberships m
  where m.id = _membership and m.tenant_id = _tenant
  for update;

  if not found then
    raise exception 'الموظف غير موجود';
  end if;
  if v_member.user_id = _actor or v_member.role::text = 'owner' then
    raise exception 'لا يمكن تعديل حساب المالك';
  end if;

  update public.memberships
  set role = _role::public.tenant_role,
      branch_id = _branch,
      modules = v_modules,
      is_active = _is_active,
      updated_at = now()
  where id = _membership and tenant_id = _tenant;

  insert into public.audit_logs (
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  )
  values (
    _tenant, _actor, 'tenant_owner.employee_updated', 'membership', _membership,
    'تعديل صلاحيات أو حالة موظف',
    jsonb_build_object(
      'reason', _reason,
      'before', jsonb_build_object('role', v_member.role, 'branch_id', v_member.branch_id, 'modules', v_member.modules, 'is_active', v_member.is_active),
      'after', jsonb_build_object('role', _role, 'branch_id', _branch, 'modules', v_modules, 'is_active', _is_active)
    )
  );

  return jsonb_build_object('ok', true, 'membership_id', _membership);
end;
$function$;

revoke all on function public.update_tenant_employee_access(uuid,uuid,uuid,text,uuid,text[],boolean,text) from public, anon, authenticated;
grant execute on function public.update_tenant_employee_access(uuid,uuid,uuid,text,uuid,text[],boolean,text) to service_role;

-- Bulk linking is atomic and refuses to overwrite existing recipes or link an empty recipe.
create or replace function public.bulk_assign_recipe_to_variants(
  _tenant uuid,
  _recipe uuid,
  _variants uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expected integer;
  v_updated integer;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;
  if not public.can_write(_tenant, 'recipes') then
    raise exception 'ليس لديك صلاحية تعديل الوصفات';
  end if;
  if _tenant is null or _recipe is null
     or coalesce(array_length(_variants, 1), 0) = 0
     or array_length(_variants, 1) > 500 then
    raise exception 'حدد وصفة وما لا يزيد عن 500 منتج';
  end if;
  if not exists (
    select 1 from public.recipes r
    where r.id = _recipe and r.tenant_id = _tenant
      and r.kind::text = 'menu_item' and r.is_active
      and exists (select 1 from public.recipe_items ri where ri.recipe_id = r.id and ri.tenant_id = _tenant)
  ) then
    raise exception 'الوصفة المختارة غير نشطة أو لا تحتوي على مكونات';
  end if;
  select count(*) into v_expected
  from public.product_variants v
  where v.id = any(_variants) and v.tenant_id = _tenant and v.recipe_id is null;
  if v_expected <> array_length(_variants, 1) then
    raise exception 'بعض المنتجات لم تعد متاحة أو مرتبطة بوصفة بالفعل. حدّث القائمة وحاول مرة أخرى';
  end if;

  update public.product_variants
  set recipe_id = _recipe
  where id = any(_variants) and tenant_id = _tenant and recipe_id is null;
  get diagnostics v_updated = row_count;
  return v_updated;
end;
$function$;

revoke all on function public.bulk_assign_recipe_to_variants(uuid,uuid,uuid[]) from public, anon;
grant execute on function public.bulk_assign_recipe_to_variants(uuid,uuid,uuid[]) to authenticated;

commit;
