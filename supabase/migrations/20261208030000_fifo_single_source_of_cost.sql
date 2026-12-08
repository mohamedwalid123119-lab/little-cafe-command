-- Make FIFO the single source of truth for cost.
--
-- Before this migration the app carried two costs for the same ingredient:
--   * inventory_cost_layers / inventory_cost_allocations, consumed oldest first
--     by trg_consume_inventory_cost_layers (true FIFO, used by the profit report), and
--   * ingredients.cost_per_base_unit, a moving weighted average written on every
--     receipt, used by recipes.cost_per_portion and therefore by every cost card,
--     product margin and stamped order item cost.
--
-- After this migration:
--   * public.fifo_unit_cost() returns the exact cost of the next _qty base units,
--     walking the same layers in the same order the consumption trigger uses,
--   * recipe cost, product margins and every cost view are built from it,
--   * a sold item is stamped with the FIFO cost the ledger actually charged it
--     (inventory_cost_allocations), which is why sale movements are now posted
--     one row per order item instead of one row per ingredient,
--   * ingredients.cost_per_base_unit is kept as a reference number only.
--
-- Past rows are not rewritten: order_items keeps the cost it was stamped with.

begin;

-- ---------------------------------------------------------------------------
-- 1. The next-unit FIFO cost
-- ---------------------------------------------------------------------------
create or replace function public.fifo_unit_cost(
  _tenant uuid,
  _ingredient uuid,
  _qty numeric
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_layer record;
  v_need numeric := _qty;
  v_take numeric;
  v_cost numeric := 0;
  v_qty numeric := 0;
begin
  if _qty is null or _qty <= 0 then
    return null;
  end if;

  for v_layer in
    select l.remaining_quantity, l.unit_cost
    from public.inventory_cost_layers l
    where l.tenant_id = _tenant
      and l.ingredient_id = _ingredient
      and l.remaining_quantity > 0
    order by l.received_at, l.source_movement_id
  loop
    exit when v_need <= 0;
    v_take := least(v_need, v_layer.remaining_quantity);
    v_cost := v_cost + v_take * v_layer.unit_cost;
    v_qty := v_qty + v_take;
    v_need := v_need - v_take;
  end loop;

  -- No layer, or not enough stock behind the layers: report the gap instead of
  -- inventing a price. Callers show "cost missing" rather than a wrong number.
  if v_qty <= 0 or v_need > 0 then
    return null;
  end if;

  return v_cost / v_qty;
end;
$function$;

revoke all on function public.fifo_unit_cost(uuid, uuid, numeric)
from public, anon;
grant execute on function public.fifo_unit_cost(uuid, uuid, numeric)
to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Recipe cost computed from FIFO layers
-- ---------------------------------------------------------------------------
alter table public.recipes
  add column if not exists cost_layers_missing boolean not null default false;

create or replace function public.recipe_fifo_cost(_recipe uuid, _depth integer default 0)
returns table (
  ingredient_cost numeric,
  packaging_cost numeric,
  optional_cost numeric,
  waste_cost numeric,
  total_cost numeric,
  cost_per_unit numeric,
  cost_per_portion numeric,
  stock_cost_per_portion numeric,
  missing_layers boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  r public.recipes%rowtype;
  v_line record;
  v_sub record;
  v_qty_base numeric;
  v_unit_cost numeric;
  v_line_cost numeric;
  v_ing numeric := 0;
  v_pack numeric := 0;
  v_opt numeric := 0;
  v_waste numeric;
  v_total numeric;
  v_yield_base numeric;
  v_missing boolean := false;
begin
  select *
  into r
  from public.recipes
  where id = _recipe;

  if not found then
    return;
  end if;

  if _depth > 10 then
    return query
      select 0::numeric, 0::numeric, 0::numeric, 0::numeric, 0::numeric,
             0::numeric, 0::numeric, 0::numeric, true;
    return;
  end if;

  for v_line in
    select
      ri.quantity,
      ri.is_optional,
      ri.ingredient_id,
      ri.sub_recipe_id,
      i.kind as ingredient_kind,
      u.factor_to_base as factor
    from public.recipe_items ri
    join public.units u on u.code = ri.unit
    left join public.ingredients i on i.id = ri.ingredient_id
    where ri.recipe_id = _recipe
    order by ri.sort_order, ri.id
  loop
    v_qty_base := v_line.quantity * v_line.factor;

    if v_line.ingredient_id is not null then
      v_unit_cost := public.fifo_unit_cost(r.tenant_id, v_line.ingredient_id, v_qty_base);
      if v_unit_cost is null then
        v_missing := true;
        v_line_cost := 0;
      else
        v_line_cost := round(v_unit_cost * v_qty_base, 4);
      end if;
    else
      select s.cost_per_unit, s.missing_layers
      into v_sub
      from public.recipe_fifo_cost(v_line.sub_recipe_id, _depth + 1) s;

      if v_sub is null or v_sub.missing_layers then
        v_missing := true;
      end if;

      v_line_cost := round(coalesce(v_sub.cost_per_unit, 0) * v_qty_base, 4);
    end if;

    if v_line.is_optional then
      v_opt := v_opt + v_line_cost;
    elsif v_line.sub_recipe_id is not null or v_line.ingredient_kind = 'raw' then
      v_ing := v_ing + v_line_cost;
    elsif v_line.ingredient_kind = 'packaging' then
      v_pack := v_pack + v_line_cost;
    end if;
  end loop;

  v_waste := round(v_ing * r.waste_percent / 100, 4);
  v_total := round(v_ing + v_pack + v_waste, 4);
  select r.yield_quantity * u.factor_to_base
  into v_yield_base
  from public.units u
  where u.code = r.yield_unit;

  return query
    select
      round(v_ing, 4),
      round(v_pack, 4),
      round(v_opt, 4),
      v_waste,
      v_total,
      case when coalesce(v_yield_base, 0) > 0 then v_total / v_yield_base else 0 end,
      round(v_total / r.yield_quantity, 4),
      round((v_ing + v_pack) / r.yield_quantity, 4),
      v_missing;
end;
$function$;

revoke all on function public.recipe_fifo_cost(uuid, integer)
from public, anon;
grant execute on function public.recipe_fifo_cost(uuid, integer)
to authenticated, service_role;

-- Stored recipe columns become a FIFO snapshot, refreshed by the same triggers
-- that already recalculate recipes (ingredient change, recipe edit, creation).
create or replace function public.recalc_recipe(_recipe uuid, _reason text default 'recalc')
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  r public.recipes%rowtype;
  v_cost record;
  v_parent uuid;
begin
  select *
  into r
  from public.recipes
  where id = _recipe
  for update;

  if not found then
    return;
  end if;

  select *
  into v_cost
  from public.recipe_fifo_cost(_recipe) f;

  update public.recipe_items ri
  set line_cost = round(s.c, 4)
  from (
    select
      ri2.id,
      case
        when ri2.ingredient_id is not null then
          coalesce(
            public.fifo_unit_cost(r.tenant_id, ri2.ingredient_id, ri2.quantity * u.factor_to_base),
            0
          ) * ri2.quantity * u.factor_to_base
        else
          coalesce(sr.cost_per_unit, 0) * ri2.quantity * u.factor_to_base
      end as c
    from public.recipe_items ri2
    join public.units u on u.code = ri2.unit
    left join public.recipes sr on sr.id = ri2.sub_recipe_id
    where ri2.recipe_id = _recipe
  ) s
  where ri.id = s.id
    and ri.line_cost is distinct from round(s.c, 4);

  update public.recipes
  set ingredient_cost = v_cost.ingredient_cost,
      packaging_cost = v_cost.packaging_cost,
      optional_cost = v_cost.optional_cost,
      waste_cost = v_cost.waste_cost,
      total_cost = v_cost.total_cost,
      cost_per_unit = v_cost.cost_per_unit,
      cost_per_portion = v_cost.cost_per_portion,
      cost_layers_missing = v_cost.missing_layers,
      cost_updated_at = now()
  where id = _recipe;

  if r.cost_updated_at is null
     or r.total_cost is distinct from v_cost.total_cost
     or r.cost_per_portion is distinct from v_cost.cost_per_portion
     or r.cost_layers_missing is distinct from v_cost.missing_layers then
    insert into public.recipe_cost_snapshots (
      tenant_id, recipe_id, ingredient_cost, packaging_cost, waste_cost,
      total_cost, cost_per_portion, reason
    )
    values (
      r.tenant_id, _recipe, v_cost.ingredient_cost, v_cost.packaging_cost,
      v_cost.waste_cost, v_cost.total_cost, v_cost.cost_per_portion, _reason
    );
  end if;

  if r.cost_per_unit is distinct from v_cost.cost_per_unit then
    for v_parent in
      select distinct recipe_id
      from public.recipe_items
      where sub_recipe_id = _recipe
    loop
      perform public.recalc_recipe(v_parent, 'sub_recipe_changed');
    end loop;
  end if;
end;
$function$;

revoke all on function public.recalc_recipe(uuid, text) from public, anon;
grant execute on function public.recalc_recipe(uuid, text) to authenticated, service_role;

-- Backfill entry point. Called once by hand after this migration is applied;
-- it is not run automatically so the history of cost snapshots stays readable.
create or replace function public.recalc_all_recipes(_reason text default 'fifo_backfill')
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_recipe uuid;
  v_count integer := 0;
begin
  for v_recipe in
    select id from public.recipes order by created_at, id
  loop
    perform public.recalc_recipe(v_recipe, _reason);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.recalc_all_recipes(text) from public, anon;
grant execute on function public.recalc_all_recipes(text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Read surfaces the screens use
-- ---------------------------------------------------------------------------
create or replace view public.v_recipe_fifo_cost
with (security_invoker = on) as
select
  r.id as recipe_id,
  r.tenant_id,
  r.name,
  r.yield_quantity,
  f.ingredient_cost,
  f.packaging_cost,
  f.optional_cost,
  f.waste_cost,
  f.total_cost,
  f.cost_per_unit,
  f.cost_per_portion,
  f.stock_cost_per_portion,
  f.missing_layers
from public.recipes r
cross join lateral public.recipe_fifo_cost(r.id) f;

grant select on public.v_recipe_fifo_cost to authenticated, service_role;

-- Variant costing now reports the FIFO cost. Column order matches the previous
-- definition so `create or replace` keeps the existing grants and dependants.
create or replace view public.v_variant_costing
with (security_invoker = on) as
select
  v.id as variant_id, v.tenant_id, v.product_id, p.name as product_name, p.image_path, p.is_active as product_active,
  p.category_id, c.name as category_name, v.name as variant_name, v.temperature, v.is_active,
  v.selling_price,
  round(case when t.prices_include_vat then v.selling_price / (1 + t.vat_percent / 100) else v.selling_price end, 4) as net_price,
  t.target_food_cost_percent,
  r.id as recipe_id, r.name as recipe_name,
  round(f.ingredient_cost / r.yield_quantity, 4) as ingredient_cost,
  round(f.packaging_cost / r.yield_quantity, 4) as packaging_cost,
  round(f.waste_cost / r.yield_quantity, 4) as waste_cost,
  f.cost_per_portion as total_cost,
  r.cost_updated_at,
  prev.cost_per_portion as previous_total_cost,
  prev.created_at as previous_cost_at,
  coalesce(f.missing_layers, false) as cost_missing_layers,
  f.stock_cost_per_portion as fifo_stock_cost
from public.product_variants v
join public.products p on p.id = v.product_id
join public.tenants t on t.id = v.tenant_id
left join public.categories c on c.id = p.category_id
left join public.recipes r on r.id = v.recipe_id
left join lateral public.recipe_fifo_cost(r.id) f on true
left join lateral (
  select s.cost_per_portion, s.created_at from public.recipe_cost_snapshots s
  where s.recipe_id = r.id order by s.created_at desc offset 1 limit 1
) prev on true;

grant select on public.v_variant_costing to authenticated, service_role;

create or replace view public.v_modifier_costing
with (security_invoker = on) as
select m.id as modifier_id, m.tenant_id, m.name, m.price_delta, m.ingredient_id, i.name as ingredient_name,
  m.quantity, m.unit, m.is_active,
  round(
    coalesce(public.fifo_unit_cost(m.tenant_id, m.ingredient_id, m.quantity * u.factor_to_base), 0)
      * m.quantity * u.factor_to_base,
    4
  ) as cost
from public.modifiers m
left join public.ingredients i on i.id = m.ingredient_id
left join public.units u on u.code = m.unit;

grant select on public.v_modifier_costing to authenticated, service_role;

-- What a screen needs to say "this ingredient has no cost layer yet".
create or replace view public.v_ingredient_cost_fifo
with (security_invoker = on) as
select
  i.tenant_id,
  i.id as ingredient_id,
  i.name,
  i.kind,
  i.base_unit,
  i.cost_per_base_unit as reference_cost_per_base_unit,
  coalesce(l.fifo_remaining, 0) as fifo_remaining,
  coalesce(l.layer_count, 0) as layer_count,
  l.next_unit_cost,
  (coalesce(l.layer_count, 0) > 0) as has_layer
from public.ingredients i
left join lateral (
  select
    sum(cl.remaining_quantity) as fifo_remaining,
    count(*) as layer_count,
    (array_agg(cl.unit_cost order by cl.received_at, cl.source_movement_id))[1] as next_unit_cost
  from public.inventory_cost_layers cl
  where cl.tenant_id = i.tenant_id
    and cl.ingredient_id = i.id
    and cl.remaining_quantity > 0
) l on true;

grant select on public.v_ingredient_cost_fifo to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Per-item sale movements, so a sold item can be stamped with its own cost
-- ---------------------------------------------------------------------------
alter table public.inventory_movements
  add column if not exists order_item_id uuid;

create index if not exists idx_inventory_movements_order_item
  on public.inventory_movements(order_item_id)
  where order_item_id is not null;

create or replace function public.pay_order(_order uuid, _payment_method text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_number bigint;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if coalesce(_payment_method, '') not in ('cash', 'card', 'wallet', 'other') then
    raise exception 'طريقة الدفع غير صحيحة';
  end if;

  select o.*
  into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not public.can_write(v_order.tenant_id, 'pos') then
    raise exception 'ليس لديك صلاحية إتمام البيع';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not exists (
       select 1
       from public.memberships m
       where m.tenant_id = v_order.tenant_id
         and m.user_id = v_uid
         and m.is_active
         and m.role::text in ('owner', 'manager', 'cashier')
         and (
           m.role::text = 'owner'
           or m.branch_id is null
           or m.branch_id = v_order.branch_id
         )
     ) then
    raise exception 'ليس لديك صلاحية تحصيل هذا الطلب';
  end if;

  -- Guards added to pay_order by 20261205150000 (online order cashier review).
  -- They are repeated here because this migration replaces the function body.
  if v_order.order_source = 'qr' and v_order.online_order_status = 'cancelled' then
    raise exception 'لا يمكن تحصيل طلب أونلاين ملغي';
  end if;

  if v_order.order_source = 'qr' and v_order.online_order_status is distinct from 'sent' then
    raise exception 'يجب إرسال طلب الأونلاين للباريستا أولاً';
  end if;

  if v_order.status <> 'pending'
     or v_order.payment_status is distinct from 'unpaid' then
    raise exception 'الطلب مدفوع أو مغلق بالفعل';
  end if;

  if v_order.barista_status = 'rejected' then
    raise exception 'الباريستا رفض الطلب؛ راجع الطلب قبل التحصيل';
  end if;

  if v_order.cash_session_id is null or not exists (
    select 1
    from public.cash_sessions cs
    where cs.id = v_order.cash_session_id
      and cs.tenant_id = v_order.tenant_id
      and cs.branch_id = v_order.branch_id
      and cs.status = 'open'
  ) then
    raise exception 'وردية الطلب مغلقة؛ لا يمكن تحصيله على هذه الوردية';
  end if;

  if not exists (
    select 1
    from public.order_items oi
    where oi.order_id = _order
      and oi.tenant_id = v_order.tenant_id
  ) then
    raise exception 'لا يمكن تحصيل طلب بدون أصناف';
  end if;

  v_number := v_order.order_number;

  -- One movement per order item per ingredient: the FIFO trigger allocates each
  -- movement separately, so the allocations belong to a single item.
  insert into public.inventory_movements (
    tenant_id,
    branch_id,
    ingredient_id,
    movement_type,
    quantity,
    unit_cost,
    reference_id,
    order_item_id,
    notes,
    created_by
  )
  select
    v_order.tenant_id,
    v_order.branch_id,
    c.ingredient_id,
    'sale',
    -round(sum(c.quantity), 3),
    i.cost_per_base_unit,
    _order,
    oi.id,
    'بيع طلب #' || v_number,
    v_uid
  from public.order_items oi
  join public.product_variants v
    on v.id = oi.variant_id
   and v.tenant_id = v_order.tenant_id
  cross join lateral public.recipe_consumption(
    v.recipe_id,
    oi.quantity
  ) c
  join public.ingredients i
    on i.id = c.ingredient_id
   and i.tenant_id = v_order.tenant_id
  where oi.order_id = _order
    and oi.tenant_id = v_order.tenant_id
    and v.recipe_id is not null
  group by oi.id, c.ingredient_id, i.cost_per_base_unit
  having round(sum(c.quantity), 3) > 0;

  -- Stamp each sold item with the cost the ledger actually charged it.
  update public.order_items oi
  set unit_cost = round(s.total_cost / nullif(oi.quantity, 0), 8)
  from (
    select
      m.order_item_id as item_id,
      sum(a.quantity * a.unit_cost) as total_cost
    from public.inventory_movements m
    join public.inventory_cost_allocations a on a.movement_id = m.id
    where m.reference_id = _order
      and m.tenant_id = v_order.tenant_id
      and m.movement_type = 'sale'
      and m.order_item_id is not null
    group by m.order_item_id
  ) s
  where oi.id = s.item_id
    and oi.tenant_id = v_order.tenant_id;

  update public.orders
  set
    status = case
      when v_order.barista_status = 'accepted'
       and v_order.barista_preparation_status = 'ready' then 'completed'
      else 'pending'
    end,
    payment_status = 'paid',
    payment_method = _payment_method,
    paid_at = now(),
    updated_at = now()
  where id = _order
    and tenant_id = v_order.tenant_id
    and status = 'pending'
    and payment_status = 'unpaid';

  if not found then
    raise exception 'تعذر إتمام عملية الدفع';
  end if;

  return _order;
end;
$function$;

revoke execute on function public.pay_order(uuid, text) from public, anon;
grant execute on function public.pay_order(uuid, text) to authenticated, service_role;

commit;
