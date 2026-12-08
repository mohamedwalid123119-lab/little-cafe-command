-- Correct a line on a received purchase invoice, and the action permissions
-- behind money-touching operations.
--
-- The invoice is the source of a cost layer: 240 cups at 3.75 instead of 1.20
-- makes every cup in every recipe cost 3.695. Until now a received invoice was
-- frozen, so the only fix was a side button on the ingredient. This makes the
-- invoice itself correctable, by the owner or manager only, with the layer,
-- the ingredient reference cost, every recipe that uses it, and an audit row
-- kept in step. What has already been consumed is never rewritten: the
-- correction applies to what remains, and a line cannot be cut below the
-- quantity that has left stock.

begin;

-- ---------------------------------------------------------------------------
-- 1. Who may do what
-- ---------------------------------------------------------------------------
create table if not exists public.action_permissions (
  action text primary key,
  allowed_roles text[] not null,
  description text,
  updated_at timestamptz not null default now()
);

insert into public.action_permissions (action, allowed_roles, description) values
  ('purchase_invoice_correct_line', array['owner','manager'], 'تعديل بند في فاتورة شراء مستلمة'),
  ('purchase_invoice_remove_line', array['owner','manager'], 'حذف بند من فاتورة شراء مستلمة'),
  ('void_paid_order', array['owner','manager'], 'إلغاء طلب مدفوع'),
  ('close_shift', array['owner','manager','cashier'], 'إغلاق وردية'),
  ('open_shift', array['owner','manager','cashier'], 'فتح وردية'),
  ('collect_payment', array['owner','manager','cashier'], 'تحصيل دفعة'),
  ('adjust_stock', array['owner','manager'], 'تسوية مخزون')
on conflict (action) do nothing;

grant select on public.action_permissions to authenticated;
grant all on public.action_permissions to service_role;

alter table public.action_permissions enable row level security;

drop policy if exists action_permissions_read on public.action_permissions;
create policy action_permissions_read on public.action_permissions
  for select to authenticated using (true);

-- The caller's own membership decides. No support-session bypass: this is a
-- money action and the owner or a manager has to be the one doing it.
create or replace function public.can_perform_action(_tenant uuid, _action text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.memberships m
    join public.action_permissions p on p.action = _action
    where m.tenant_id = _tenant
      and m.user_id = auth.uid()
      and m.is_active
      and m.role::text = any (p.allowed_roles)
  );
$function$;

revoke all on function public.can_perform_action(uuid, text) from public, anon;
grant execute on function public.can_perform_action(uuid, text) to authenticated, service_role;

create or replace function public.require_action(_tenant uuid, _action text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if not public.can_perform_action(_tenant, _action) then
    raise exception 'هذا الإجراء متاح للمالك أو المدير فقط';
  end if;
end;
$function$;

revoke all on function public.require_action(uuid, text) from public, anon;
grant execute on function public.require_action(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. The audit trail every money action writes
-- ---------------------------------------------------------------------------
create table if not exists public.action_audit_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  summary text,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_action_audit_entity
  on public.action_audit_log(tenant_id, entity_type, entity_id, created_at desc);

grant select on public.action_audit_log to authenticated;
grant all on public.action_audit_log to service_role;

alter table public.action_audit_log enable row level security;

drop policy if exists action_audit_log_read on public.action_audit_log;
create policy action_audit_log_read on public.action_audit_log
  for select to authenticated
  using (public.has_module(tenant_id, 'purchasing') or public.has_module(tenant_id, 'inventory'));

-- ---------------------------------------------------------------------------
-- 3. Tie each receipt movement to the invoice line that produced it
-- ---------------------------------------------------------------------------
alter table public.inventory_movements
  add column if not exists purchase_item_id uuid;

create index if not exists idx_inventory_movements_purchase_item
  on public.inventory_movements(purchase_item_id)
  where purchase_item_id is not null;

create or replace function public.purchase_after_receive()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if new.status = 'received' and old.status = 'draft' then
    insert into public.inventory_movements (
      tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost,
      reference_id, purchase_item_id, notes, created_by
    )
    select
      new.tenant_id, new.branch_id, pi.ingredient_id, 'purchase', pi.quantity, pi.unit_cost,
      new.id, pi.id,
      'استلام فاتورة شراء' || coalesce(' ' || new.reference_number, ''), auth.uid()
    from public.purchase_items pi
    where pi.purchase_id = new.id;
  end if;
  return null;
end;
$function$;

-- The invoice freeze stays, except for the audited correction path below, which
-- turns this flag on for the statements it owns.
create or replace function public.purchase_item_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_status text;
  v_pid uuid := coalesce(new.purchase_id, old.purchase_id);
begin
  if coalesce(current_setting('cafeos.purchase_line_correction', true), 'off') = 'on' then
    return coalesce(new, old);
  end if;

  select status into v_status from public.purchases where id = v_pid;

  if v_status is not null and v_status <> 'draft' then
    raise exception 'لا يمكن تعديل فاتورة شراء بعد استلامها أو إلغائها';
  end if;

  return coalesce(new, old);
end;
$function$;

create or replace function public.purchase_status_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if coalesce(current_setting('cafeos.purchase_line_correction', true), 'off') = 'on' then
    return new;
  end if;

  if old.status <> 'draft' and (new.status is distinct from old.status or new.total_amount is distinct from old.total_amount
      or new.branch_id is distinct from old.branch_id) then
    raise exception 'لا يمكن تعديل فاتورة شراء بعد استلامها أو إلغائها';
  end if;

  if new.status = 'received' and old.status = 'draft' then
    if not exists (select 1 from public.purchase_items where purchase_id = new.id) then
      raise exception 'لا يمكن استلام فاتورة بدون أصناف';
    end if;
    new.received_at := coalesce(new.received_at, now());
  end if;

  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Locate the layer behind one invoice line
-- ---------------------------------------------------------------------------
create or replace function public.purchase_invoice_line_layer(_purchase_item uuid)
returns public.inventory_cost_layers
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_item public.purchase_items%rowtype;
  v_layer public.inventory_cost_layers%rowtype;
  v_matches integer;
begin
  select * into v_item from public.purchase_items where id = _purchase_item;

  if not found then
    raise exception 'بند الفاتورة غير موجود';
  end if;

  select count(*) into v_matches
  from public.inventory_movements m
  where m.purchase_item_id = _purchase_item;

  if v_matches = 1 then
    select l.* into v_layer
    from public.inventory_cost_layers l
    join public.inventory_movements m on m.id = l.source_movement_id
    where m.purchase_item_id = _purchase_item
    limit 1;

    return v_layer;
  end if;

  -- Invoices received before this migration have no purchase_item_id. Fall back
  -- only when the invoice carries exactly one purchase movement for the ingredient.
  select count(*) into v_matches
  from public.inventory_movements m
  where m.reference_id = v_item.purchase_id
    and m.ingredient_id = v_item.ingredient_id
    and m.movement_type = 'purchase';

  if v_matches <> 1 then
    raise exception 'تعذر تحديد حركة المخزون الخاصة بهذا البند';
  end if;

  select l.* into v_layer
  from public.inventory_cost_layers l
  join public.inventory_movements m on m.id = l.source_movement_id
  where m.reference_id = v_item.purchase_id
    and m.ingredient_id = v_item.ingredient_id
    and m.movement_type = 'purchase'
  limit 1;

  return v_layer;
end;
$function$;

revoke all on function public.purchase_invoice_line_layer(uuid) from public, anon;
grant execute on function public.purchase_invoice_line_layer(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Apply a correction to one line
-- ---------------------------------------------------------------------------
create or replace function public.apply_purchase_invoice_line_correction(
  _purchase_item uuid,
  _quantity numeric,
  _unit_cost numeric,
  _reason text,
  _audit boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_item public.purchase_items%rowtype;
  v_purchase public.purchases%rowtype;
  v_layer public.inventory_cost_layers%rowtype;
  v_layer_id uuid;
  v_consumed numeric(14,3);
  v_old_quantity numeric(14,3);
  v_old_unit_cost numeric(12,4);
  v_ingredient public.ingredients%rowtype;
  v_old_ingredient_cost numeric(20,8);
  v_recipe record;
  v_before numeric(16,4);
  v_after numeric(16,4);
  v_recipes jsonb := '[]'::jsonb;
  v_total numeric(14,2);
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select * into v_item
  from public.purchase_items
  where id = _purchase_item
  for update;

  if not found then
    raise exception 'بند الفاتورة غير موجود';
  end if;

  select * into v_purchase
  from public.purchases
  where id = v_item.purchase_id
  for update;

  if v_purchase.status <> 'received' then
    raise exception 'التصحيح متاح للفواتير المستلمة فقط';
  end if;

  perform public.require_action(v_purchase.tenant_id, 'purchase_invoice_correct_line');

  if _quantity is null or _quantity <= 0 then
    raise exception 'الكمية غير صحيحة';
  end if;

  if _unit_cost is null or _unit_cost < 0 then
    raise exception 'سعر الوحدة غير صحيح';
  end if;

  if _reason is null or char_length(btrim(_reason)) < 3 then
    raise exception 'اكتب سبب التعديل';
  end if;

  v_layer := public.purchase_invoice_line_layer(_purchase_item);

  if v_layer.id is null then
    raise exception 'لا توجد طبقة تكلفة مرتبطة بهذا البند';
  end if;

  v_layer_id := v_layer.id;

  select * into v_layer
  from public.inventory_cost_layers
  where id = v_layer_id
  for update;

  v_consumed := v_layer.original_quantity - v_layer.remaining_quantity;
  v_old_quantity := v_item.quantity;
  v_old_unit_cost := v_item.unit_cost;

  if _quantity < v_consumed then
    raise exception
      'تم استهلاك % من هذا البند ولا يمكن تقليل الكمية إلى أقل من ذلك',
      round(v_consumed, 3);
  end if;

  if _quantity = v_old_quantity and _unit_cost = v_old_unit_cost then
    return jsonb_build_object('changed', false);
  end if;

  select * into v_ingredient
  from public.ingredients
  where id = v_item.ingredient_id
  for update;

  v_old_ingredient_cost := v_ingredient.cost_per_base_unit;

  perform set_config('cafeos.purchase_line_correction', 'on', true);

  update public.purchase_items
  set quantity = _quantity,
      unit_cost = _unit_cost
  where id = _purchase_item;

  update public.inventory_movements
  set quantity = _quantity,
      unit_cost = _unit_cost
  where id = v_layer.source_movement_id;

  update public.inventory_cost_layers
  set original_quantity = _quantity,
      remaining_quantity = _quantity - v_consumed,
      unit_cost = _unit_cost
  where id = v_layer.id;

  select coalesce(sum(line_total), 0) into v_total
  from public.purchase_items
  where purchase_id = v_purchase.id;

  update public.purchases
  set total_amount = v_total
  where id = v_purchase.id;

  -- The reference cost follows the corrected line; the ledger layer above is
  -- what actually drives recipe cost from here on.
  if v_old_ingredient_cost is distinct from _unit_cost then
    perform set_config('cafeos.purchase_cost_write', 'on', true);
    update public.ingredients
    set cost_per_base_unit = _unit_cost,
        updated_at = now()
    where id = v_item.ingredient_id;
    perform set_config('cafeos.purchase_cost_write', 'off', true);

    insert into public.ingredient_cost_history (
      tenant_id, ingredient_id,
      old_purchase_price, new_purchase_price,
      old_purchase_quantity, new_purchase_quantity,
      old_purchase_unit, new_purchase_unit,
      old_cost_per_base_unit, new_cost_per_base_unit,
      changed_by, source_type, source_purchase_id
    )
    values (
      v_purchase.tenant_id, v_item.ingredient_id,
      v_ingredient.purchase_price, _unit_cost,
      v_ingredient.purchase_quantity, _quantity,
      v_ingredient.purchase_unit, v_ingredient.base_unit,
      v_old_ingredient_cost, _unit_cost,
      v_uid, 'purchase_invoice_correction', v_purchase.id
    );
  end if;

  perform set_config('cafeos.purchase_line_correction', 'off', true);

  for v_recipe in
    select distinct r.id, r.name
    from public.recipe_items ri
    join public.recipes r on r.id = ri.recipe_id
    where ri.ingredient_id = v_item.ingredient_id
    order by r.name
  loop
    select cost_per_portion into v_before from public.recipes where id = v_recipe.id;
    perform public.recalc_recipe(v_recipe.id, 'purchase_invoice_corrected');
    select cost_per_portion into v_after from public.recipes where id = v_recipe.id;

    v_recipes := v_recipes || jsonb_build_object(
      'recipe_id', v_recipe.id,
      'name', v_recipe.name,
      'before', v_before,
      'after', v_after
    );
  end loop;

  if _audit then
    insert into public.action_audit_log (
      tenant_id, actor_id, action, entity_type, entity_id, summary, before_data, after_data
    )
    values (
      v_purchase.tenant_id, v_uid, 'purchase_invoice_correct_line', 'purchase', v_purchase.id,
      'تصحيح بند في فاتورة شراء',
      jsonb_build_object(
        'purchase_item_id', _purchase_item,
        'ingredient_id', v_item.ingredient_id,
        'quantity', v_old_quantity,
        'unit_cost', v_old_unit_cost,
        'line_total', round(v_old_quantity * v_old_unit_cost, 2),
        'layer_remaining', v_layer.remaining_quantity,
        'layer_consumed', v_consumed,
        'ingredient_cost', v_old_ingredient_cost
      ),
      jsonb_build_object(
        'purchase_item_id', _purchase_item,
        'ingredient_id', v_item.ingredient_id,
        'quantity', _quantity,
        'unit_cost', _unit_cost,
        'line_total', round(_quantity * _unit_cost, 2),
        'layer_remaining', _quantity - v_consumed,
        'layer_consumed', v_consumed,
        'ingredient_cost', _unit_cost,
        'recipes', v_recipes,
        'reason', btrim(_reason)
      )
    );
  end if;

  return jsonb_build_object(
    'changed', true,
    'consumed', v_consumed,
    'layer_remaining', _quantity - v_consumed,
    'old_quantity', v_old_quantity,
    'new_quantity', _quantity,
    'old_unit_cost', v_old_unit_cost,
    'new_unit_cost', _unit_cost,
    'purchase_total', v_total,
    'recipes', v_recipes
  );
end;
$function$;

revoke all on function public.apply_purchase_invoice_line_correction(uuid, numeric, numeric, text, boolean)
  from public, anon;
grant execute on function public.apply_purchase_invoice_line_correction(uuid, numeric, numeric, text, boolean)
  to authenticated, service_role;

-- What the screen shows before saving: which recipes move, and by how much.
-- It applies the correction inside a block that always rolls back, so the
-- preview is the real recalculation rather than an estimate.
create or replace function public.preview_purchase_invoice_line_correction(
  _purchase_item uuid,
  _quantity numeric,
  _unit_cost numeric,
  _reason text default 'preview'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_result jsonb;
begin
  begin
    v_result := public.apply_purchase_invoice_line_correction(
      _purchase_item, _quantity, _unit_cost, coalesce(_reason, 'preview'), false
    );
    raise exception 'cafeos_preview_rollback';
  exception
    when others then
      if sqlerrm = 'cafeos_preview_rollback' then
        return v_result;
      end if;
      raise;
  end;
end;
$function$;

revoke all on function public.preview_purchase_invoice_line_correction(uuid, numeric, numeric, text)
  from public, anon;
grant execute on function public.preview_purchase_invoice_line_correction(uuid, numeric, numeric, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Remove a line that should never have been there
-- ---------------------------------------------------------------------------
create or replace function public.remove_purchase_invoice_line(
  _purchase_item uuid,
  _reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_item public.purchase_items%rowtype;
  v_purchase public.purchases%rowtype;
  v_layer public.inventory_cost_layers%rowtype;
  v_layer_id uuid;
  v_consumed numeric(14,3);
  v_ingredient public.ingredients%rowtype;
  v_recipe record;
  v_before numeric(16,4);
  v_after numeric(16,4);
  v_recipes jsonb := '[]'::jsonb;
  v_total numeric(14,2);
  v_items_left integer;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select * into v_item from public.purchase_items where id = _purchase_item for update;

  if not found then
    raise exception 'بند الفاتورة غير موجود';
  end if;

  select * into v_purchase from public.purchases where id = v_item.purchase_id for update;

  if v_purchase.status <> 'received' then
    raise exception 'الحذف متاح للفواتير المستلمة فقط';
  end if;

  perform public.require_action(v_purchase.tenant_id, 'purchase_invoice_remove_line');

  if _reason is null or char_length(btrim(_reason)) < 3 then
    raise exception 'اكتب سبب الحذف';
  end if;

  v_layer := public.purchase_invoice_line_layer(_purchase_item);
  v_layer_id := v_layer.id;

  select * into v_layer
  from public.inventory_cost_layers
  where id = v_layer_id
  for update;

  v_consumed := v_layer.original_quantity - v_layer.remaining_quantity;

  if v_consumed > 0 then
    raise exception
      'تم استهلاك % من هذا البند؛ لا يمكن حذفه بعد أن خرج من المخزون',
      round(v_consumed, 3);
  end if;

  select count(*) into v_items_left
  from public.purchase_items
  where purchase_id = v_purchase.id;

  if v_items_left <= 1 then
    raise exception 'لا يمكن حذف آخر بند في الفاتورة؛ استخدم إلغاء الفاتورة';
  end if;

  select * into v_ingredient from public.ingredients where id = v_item.ingredient_id;

  perform set_config('cafeos.purchase_line_correction', 'on', true);

  delete from public.inventory_cost_layers where id = v_layer.id;
  delete from public.inventory_movements where id = v_layer.source_movement_id;
  delete from public.purchase_items where id = _purchase_item;

  select coalesce(sum(line_total), 0) into v_total
  from public.purchase_items
  where purchase_id = v_purchase.id;

  update public.purchases set total_amount = v_total where id = v_purchase.id;

  perform set_config('cafeos.purchase_line_correction', 'off', true);

  for v_recipe in
    select distinct r.id, r.name
    from public.recipe_items ri
    join public.recipes r on r.id = ri.recipe_id
    where ri.ingredient_id = v_item.ingredient_id
    order by r.name
  loop
    select cost_per_portion into v_before from public.recipes where id = v_recipe.id;
    perform public.recalc_recipe(v_recipe.id, 'purchase_invoice_line_removed');
    select cost_per_portion into v_after from public.recipes where id = v_recipe.id;

    v_recipes := v_recipes || jsonb_build_object(
      'recipe_id', v_recipe.id,
      'name', v_recipe.name,
      'before', v_before,
      'after', v_after
    );
  end loop;

  insert into public.action_audit_log (
    tenant_id, actor_id, action, entity_type, entity_id, summary, before_data, after_data
  )
  values (
    v_purchase.tenant_id, v_uid, 'purchase_invoice_remove_line', 'purchase', v_purchase.id,
    'حذف بند من فاتورة شراء',
    jsonb_build_object(
      'purchase_item_id', _purchase_item,
      'ingredient_id', v_item.ingredient_id,
      'quantity', v_item.quantity,
      'unit_cost', v_item.unit_cost,
      'line_total', round(v_item.quantity * v_item.unit_cost, 2),
      'layer_remaining', v_layer.remaining_quantity,
      'ingredient_cost', v_ingredient.cost_per_base_unit
    ),
    jsonb_build_object(
      'purchase_item_id', _purchase_item,
      'removed', true,
      'recipes', v_recipes,
      'reason', btrim(_reason)
    )
  );

  return jsonb_build_object(
    'removed', true,
    'purchase_total', v_total,
    'recipes', v_recipes
  );
end;
$function$;

revoke all on function public.remove_purchase_invoice_line(uuid, text) from public, anon;
grant execute on function public.remove_purchase_invoice_line(uuid, text) to authenticated, service_role;

commit;
