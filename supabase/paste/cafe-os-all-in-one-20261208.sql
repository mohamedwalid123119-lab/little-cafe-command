-- CAFE OS one-paste setup for the live project.
-- Batch 1 and batch 2, as delivered, with the drops a database that has drifted
-- from an earlier partial application needs before the creates can run:
-- the four costing views (their column sets and types changed) and two functions
-- whose return type and parameter names changed. Each drop sits in the same
-- transaction as its create, so a failure rolls both back.
-- Idempotent against a fresh database and against this project.
-- كل حاجة في رسالة واحدة: الحزمة الأولى + الحزمة التانية. انسخها كلها وشغّلها مرة واحدة بالترتيب.
begin;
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
drop view if exists public.v_recipe_fifo_cost;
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
drop view if exists public.v_variant_costing;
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
drop view if exists public.v_modifier_costing;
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
drop view if exists public.v_ingredient_cost_fifo;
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
begin;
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
drop function if exists public.purchase_invoice_line_layer(_purchase_item uuid);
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
drop function if exists public.apply_purchase_invoice_line_correction(uuid, numeric, numeric, text, boolean);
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
begin;
alter table public.order_items
add column if not exists refunded_quantity numeric(14,3) not null default 0;
alter table public.orders
add column if not exists refunded_amount numeric(14,2) not null default 0;
create table if not exists public.order_refunds (
id uuid primary key default gen_random_uuid(),
tenant_id uuid not null references public.tenants(id) on delete cascade,
branch_id uuid not null,
order_id uuid not null references public.orders(id) on delete cascade,
cash_session_id uuid,
amount numeric(14,2) not null check (amount >= 0),
restocked boolean not null default true,
reason text not null,
actor_id uuid,
created_at timestamptz not null default now()
);
create index if not exists idx_order_refunds_order on public.order_refunds(order_id);
create index if not exists idx_order_refunds_tenant_date on public.order_refunds(tenant_id, created_at desc);
create table if not exists public.order_refund_items (
id uuid primary key default gen_random_uuid(),
tenant_id uuid not null references public.tenants(id) on delete cascade,
refund_id uuid not null references public.order_refunds(id) on delete cascade,
order_item_id uuid not null,
quantity numeric(14,3) not null check (quantity > 0),
unit_price numeric(14,2) not null,
amount numeric(14,2) not null,
cost_reversed numeric(20,8) not null default 0,
created_at timestamptz not null default now()
);
create index if not exists idx_order_refund_items_refund on public.order_refund_items(refund_id);
grant select on public.order_refunds to authenticated;
grant select on public.order_refund_items to authenticated;
grant all on public.order_refunds to service_role;
grant all on public.order_refund_items to service_role;
alter table public.order_refunds enable row level security;
alter table public.order_refund_items enable row level security;
drop policy if exists order_refunds_read on public.order_refunds;
create policy order_refunds_read on public.order_refunds
for select to authenticated
using (public.has_module(tenant_id, 'reports') or public.has_module(tenant_id, 'pos'));
drop policy if exists order_refund_items_read on public.order_refund_items;
create policy order_refund_items_read on public.order_refund_items
for select to authenticated
using (public.has_module(tenant_id, 'reports') or public.has_module(tenant_id, 'pos'));
insert into public.action_permissions (action, allowed_roles, description) values
('refund_order_items', array['owner','manager'], 'مرتجع جزئي أو كلي على طلب مدفوع')
on conflict (action) do nothing;
create or replace function public.create_inventory_cost_layer()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
if new.quantity > 0
and new.movement_type in (
'purchase',
'transfer_in',
'adjustment'
)
and coalesce(new.notes, '')
not like 'إرجاع مخزون%' then
insert into public.inventory_cost_layers (
tenant_id,
branch_id,
ingredient_id,
source_movement_id,
received_at,
original_quantity,
remaining_quantity,
unit_cost
)
values (
new.tenant_id,
new.branch_id,
new.ingredient_id,
new.id,
new.created_at,
new.quantity,
new.quantity,
new.unit_cost
);
end if;
return new;
end;
$function$;
create or replace function public.refund_order_items(
_order uuid,
_items jsonb,
_reason text,
_restock boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
v_uid uuid := auth.uid();
v_order public.orders%rowtype;
v_session uuid;
v_refund_id uuid;
v_requested record;
v_item public.order_items%rowtype;
v_available numeric(14,3);
v_amount numeric(14,2);
v_total numeric(14,2) := 0;
v_cost_reversed numeric(20,8);
v_move record;
v_alloc record;
v_restore numeric(14,3);
v_movement_qty numeric(14,3);
v_line_cost numeric(20,8);
v_lines jsonb := '[]'::jsonb;
v_fully_refunded boolean;
begin
if v_uid is null then
raise exception 'يجب تسجيل الدخول أولاً';
end if;
select * into v_order
from public.orders
where id = _order
for update;
if not found then
raise exception 'الطلب غير موجود';
end if;
perform public.require_action(v_order.tenant_id, 'refund_order_items');
if v_order.payment_status not in ('paid', 'refunded') then
raise exception 'المرتجع متاح لطلب مدفوع فقط';
end if;
if _reason is null or char_length(btrim(_reason)) < 3 then
raise exception 'اكتب سبب المرتجع';
end if;
if _items is null or jsonb_typeof(_items) <> 'array' or jsonb_array_length(_items) = 0 then
raise exception 'حدد الأصناف المرتجعة';
end if;
select cs.id into v_session
from public.cash_sessions cs
where cs.tenant_id = v_order.tenant_id
and cs.branch_id = v_order.branch_id
and cs.status = 'open'
order by cs.opened_at desc
limit 1;
if v_session is null then
raise exception 'افتح وردية أولاً؛ المرتجع يُسجل على الوردية الحالية';
end if;
insert into public.order_refunds (
tenant_id, branch_id, order_id, cash_session_id, amount, restocked, reason, actor_id
)
values (
v_order.tenant_id, v_order.branch_id, _order, v_session, 0, _restock, btrim(_reason), v_uid
)
returning id into v_refund_id;
for v_requested in
select
(entry.value ->> 'order_item_id')::uuid as order_item_id,
coalesce((entry.value ->> 'quantity')::numeric, 0) as quantity
from jsonb_array_elements(_items) as entry
loop
if v_requested.order_item_id is null or v_requested.quantity <= 0 then
raise exception 'بيانات الأصناف المرتجعة غير صحيحة';
end if;
select * into v_item
from public.order_items
where id = v_requested.order_item_id
and order_id = _order
and tenant_id = v_order.tenant_id
for update;
if not found then
raise exception 'أحد الأصناف لا ينتمي لهذا الطلب';
end if;
v_available := v_item.quantity - v_item.refunded_quantity;
if v_requested.quantity > v_available then
raise exception
'الكمية المرتجعة أكبر من المتاح للصنف %: المتاح %',
v_item.product_name, v_available;
end if;
v_amount := round(v_requested.quantity * v_item.unit_price, 2);
v_cost_reversed := 0;
if _restock then
for v_move in
select m.id, m.quantity
from public.inventory_movements m
where m.order_item_id = v_item.id
and m.movement_type = 'sale'
order by m.created_at, m.id
loop
v_movement_qty := abs(v_move.quantity);
if v_movement_qty > 0 then
v_restore := least(
v_movement_qty,
round(v_requested.quantity * v_movement_qty / nullif(v_item.quantity, 0), 3)
);
if v_restore > 0 then
for v_alloc in
select a.id, a.cost_layer_id, a.quantity, a.unit_cost
from public.inventory_cost_allocations a
where a.movement_id = v_move.id
order by a.unit_cost, a.id
loop
declare
v_take numeric(14,3) := least(
v_alloc.quantity,
round(v_restore * v_alloc.quantity / nullif(v_movement_qty, 0), 3)
);
begin
if v_take > 0 then
update public.inventory_cost_layers
set remaining_quantity = least(remaining_quantity + v_take, original_quantity)
where id = v_alloc.cost_layer_id;
v_cost_reversed := v_cost_reversed + v_take * v_alloc.unit_cost;
end if;
end;
end loop;
insert into public.inventory_movements (
tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost,
reference_id, order_item_id, notes, created_by
)
select
m.tenant_id, m.branch_id, m.ingredient_id, 'adjustment', v_restore, m.unit_cost,
_order, v_item.id, 'إرجاع مخزون لمرتجع طلب #' || v_order.order_number, v_uid
from public.inventory_movements m
where m.id = v_move.id;
end if;
end if;
end loop;
end if;
insert into public.order_refund_items (
tenant_id, refund_id, order_item_id, quantity, unit_price, amount, cost_reversed
)
values (
v_order.tenant_id, v_refund_id, v_item.id, v_requested.quantity,
v_item.unit_price, v_amount, v_cost_reversed
);
update public.order_items
set refunded_quantity = refunded_quantity + v_requested.quantity
where id = v_item.id;
v_total := v_total + v_amount;
v_lines := v_lines || jsonb_build_object(
'order_item_id', v_item.id,
'product_name', v_item.product_name,
'quantity', v_requested.quantity,
'amount', v_amount
);
end loop;
update public.order_refunds set amount = v_total where id = v_refund_id;
update public.orders
set refunded_amount = refunded_amount + v_total,
updated_at = now()
where id = _order;
select not exists (
select 1
from public.order_items oi
where oi.order_id = _order
and oi.refunded_quantity < oi.quantity
) into v_fully_refunded;
if v_fully_refunded then
update public.orders set payment_status = 'refunded' where id = _order;
end if;
insert into public.action_audit_log (
tenant_id, actor_id, action, entity_type, entity_id, summary, before_data, after_data
)
values (
v_order.tenant_id, v_uid, 'refund_order_items', 'order', _order,
'مرتجع على طلب #' || v_order.order_number,
jsonb_build_object(
'total', v_order.total,
'paid', v_order.total,
'refunded_amount', v_order.refunded_amount
),
jsonb_build_object(
'refund_id', v_refund_id,
'cash_session_id', v_session,
'amount', v_total,
'restocked', _restock,
'items', v_lines,
'reason', btrim(_reason)
)
);
return jsonb_build_object(
'refund_id', v_refund_id,
'amount', v_total,
'cash_session_id', v_session,
'restocked', _restock,
'fully_refunded', v_fully_refunded,
'items', v_lines
);
end;
$function$;
revoke all on function public.refund_order_items(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.refund_order_items(uuid, jsonb, text, boolean)
to authenticated, service_role;
create or replace function public.refunds_summary(
_tenant uuid,
_branch uuid,
_from date,
_to date
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
with scope as (
select r.*
from public.order_refunds r
where r.tenant_id = _tenant
and (_branch is null or r.branch_id = _branch)
and r.created_at >= _from::timestamptz
and r.created_at < (_to + 1)::timestamptz
)
select jsonb_build_object(
'count', (select count(*) from scope),
'amount', coalesce((select sum(amount) from scope), 0),
'restocked_amount', coalesce((select sum(amount) from scope where restocked), 0)
);
$function$;
revoke all on function public.refunds_summary(uuid, uuid, date, date) from public, anon;
grant execute on function public.refunds_summary(uuid, uuid, date, date)
to authenticated, service_role;
commit;
select public.recalc_all_recipes('fifo_single_source_backfill');

begin;
CREATE OR REPLACE FUNCTION public.pay_order(_order uuid, _payment_method text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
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
perform public.require_action(v_order.tenant_id, 'collect_payment');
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
CREATE OR REPLACE FUNCTION public.void_order(_order uuid, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
v_uid uuid := auth.uid();
o public.orders%rowtype;
v_move record;
v_alloc record;
v_allocated numeric(14,3);
begin
if v_uid is null then
raise exception 'يجب تسجيل الدخول أولاً';
end if;
select *
into o
from public.orders
where id = _order
for update;
if not found then
raise exception 'الطلب غير موجود';
end if;
perform public.require_action(o.tenant_id, 'void_paid_order');
if not public.platform_admin_has_operational_support_session(o.tenant_id)
and (
not exists (
select 1
from public.memberships
where tenant_id = o.tenant_id
and user_id = v_uid
and is_active
and role in ('owner', 'manager')
)
or not public.tenant_is_writable(o.tenant_id)
) then
raise exception 'إلغاء الطلبات متاح للمالك أو المدير فقط';
end if;
if o.status not in ('pending', 'completed')
or o.payment_status is distinct from 'paid' then
raise exception 'الطلب ليس مدفوعاً وقابلاً للإلغاء';
end if;
if o.cash_session_id is not null
and exists (
select 1
from public.cash_sessions
where id = o.cash_session_id
and status = 'closed'
) then
raise exception 'لا يمكن إلغاء طلب في وردية مغلقة';
end if;
if _reason is null or char_length(trim(_reason)) < 2 then
raise exception 'اكتب سبب الإلغاء';
end if;
for v_move in
select m.id, m.quantity
from public.inventory_movements m
where m.reference_id = _order
and m.movement_type = 'sale'
order by m.created_at, m.id
loop
select coalesce(sum(a.quantity), 0)
into v_allocated
from public.inventory_cost_allocations a
where a.movement_id = v_move.id;
if v_allocated <> abs(v_move.quantity) then
raise exception
'لا يمكن إلغاء الطلب: تخصيصات FIFO غير مكتملة لحركة المخزون %',
v_move.id;
end if;
end loop;
for v_move in
select m.id
from public.inventory_movements m
where m.reference_id = _order
and m.movement_type = 'sale'
order by m.created_at, m.id
loop
for v_alloc in
select a.cost_layer_id, a.quantity
from public.inventory_cost_allocations a
where a.movement_id = v_move.id
order by a.cost_layer_id
loop
update public.inventory_cost_layers
set remaining_quantity = remaining_quantity + v_alloc.quantity
where id = v_alloc.cost_layer_id
and remaining_quantity + v_alloc.quantity <= original_quantity;
if not found then
raise exception 'تعذر استعادة طبقة تكلفة المخزون';
end if;
end loop;
end loop;
update public.orders
set status = 'cancelled',
notes = left(
concat_ws(' | ', notes, 'إلغاء: ' || trim(_reason)),
500
)
where id = _order;
insert into public.inventory_movements (
tenant_id,
branch_id,
ingredient_id,
movement_type,
quantity,
unit_cost,
reference_id,
notes,
created_by
)
select
m.tenant_id,
m.branch_id,
m.ingredient_id,
'adjustment',
-m.quantity,
m.unit_cost,
_order,
'إرجاع مخزون لإلغاء طلب #' || o.order_number,
v_uid
from public.inventory_movements m
where m.reference_id = _order
and m.movement_type = 'sale';
end;
$function$;
commit;
begin;
create table if not exists public.order_payments (
id uuid primary key default gen_random_uuid(),
tenant_id uuid not null references public.tenants(id) on delete cascade,
branch_id uuid not null,
order_id uuid not null references public.orders(id) on delete cascade,
method text not null check (method in ('cash','card','wallet','other')),
amount numeric(14,2) not null check (amount > 0),
cash_session_id uuid,
created_by uuid,
created_at timestamptz not null default now()
);
create index if not exists idx_order_payments_order on public.order_payments(order_id);
alter table public.order_payments enable row level security;
drop policy if exists order_payments_read on public.order_payments;
create policy order_payments_read on public.order_payments
for select to authenticated
using (public.has_module(tenant_id, 'pos') or public.has_module(tenant_id, 'reports'));
CREATE OR REPLACE FUNCTION public.pay_order_split(_order uuid, _payments jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
v_uid uuid := auth.uid();
v_order public.orders%rowtype;
v_number bigint;
begin
if v_uid is null then
raise exception 'يجب تسجيل الدخول أولاً';
end if;
if jsonb_typeof(_payments) is distinct from 'array' or jsonb_array_length(_payments) = 0 then
raise exception 'حدد طريقة دفع واحدة على الأقل';
end if;
if exists (
select 1
from jsonb_array_elements(_payments) p
where coalesce(p->>'method', '') not in ('cash', 'card', 'wallet', 'other')
or coalesce((p->>'amount')::numeric, 0) <= 0
) then
raise exception 'طريقة الدفع أو المبلغ غير صحيح';
end if;
select o.*
into v_order
from public.orders o
where o.id = _order
for update;
if not found then
raise exception 'الطلب غير موجود';
end if;
perform public.require_action(v_order.tenant_id, 'collect_payment');
if round((select coalesce(sum((p->>'amount')::numeric), 0) from jsonb_array_elements(_payments) p), 2)
<> round(v_order.total, 2) then
raise exception 'مجموع الدفعات لازم يساوي إجمالي الفاتورة';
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
insert into public.order_payments (
tenant_id, branch_id, order_id, method, amount, cash_session_id, created_by
)
select v_order.tenant_id, v_order.branch_id, _order,
p->>'method', round((p->>'amount')::numeric, 2), v_order.cash_session_id, v_uid
from jsonb_array_elements(_payments) p;
update public.orders
set
status = case
when v_order.barista_status = 'accepted'
and v_order.barista_preparation_status = 'ready' then 'completed'
else 'pending'
end,
payment_status = 'paid',
payment_method = 'split',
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
revoke all on function public.pay_order_split(uuid, jsonb) from public, anon;
grant execute on function public.pay_order_split(uuid, jsonb) to authenticated, service_role;
commit;
begin;
alter table public.inventory_cost_layers
add column if not exists purchase_item_id uuid;
create index if not exists idx_inventory_cost_layers_purchase_item
on public.inventory_cost_layers(purchase_item_id);
create or replace function public.create_inventory_cost_layer()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
if new.quantity > 0
and new.movement_type in (
'purchase',
'transfer_in',
'adjustment'
)
and coalesce(new.notes, '')
not like 'إرجاع مخزون%' then
insert into public.inventory_cost_layers (
tenant_id,
branch_id,
ingredient_id,
source_movement_id,
purchase_item_id,
received_at,
original_quantity,
remaining_quantity,
unit_cost
)
values (
new.tenant_id,
new.branch_id,
new.ingredient_id,
new.id,
new.purchase_item_id,
new.created_at,
new.quantity,
new.quantity,
new.unit_cost
);
end if;
return new;
end;
$function$;
commit;
begin;
drop policy if exists cash_sessions_open_roles on public.cash_sessions;
create policy cash_sessions_open_roles on public.cash_sessions
as restrictive for insert to authenticated
with check (public.can_perform_action(tenant_id, 'open_shift'));
drop policy if exists cash_sessions_close_roles on public.cash_sessions;
create policy cash_sessions_close_roles on public.cash_sessions
as restrictive for update to authenticated
using (public.can_perform_action(tenant_id, 'close_shift'))
with check (public.can_perform_action(tenant_id, 'close_shift'));
commit;
begin;
create table if not exists public.order_delivery_details (
order_id uuid primary key references public.orders(id) on delete cascade,
tenant_id uuid not null references public.tenants(id) on delete cascade,
branch_id uuid not null,
customer_name text not null,
phone text not null,
address text not null,
notes text,
created_by uuid,
created_at timestamptz not null default now(),
updated_at timestamptz not null default now()
);
create index if not exists idx_order_delivery_details_tenant
on public.order_delivery_details(tenant_id, created_at desc);
alter table public.order_delivery_details enable row level security;
drop policy if exists order_delivery_details_read on public.order_delivery_details;
create policy order_delivery_details_read on public.order_delivery_details
for select to authenticated
using (public.has_module(tenant_id, 'pos') or public.has_module(tenant_id, 'reports'));
drop policy if exists order_delivery_details_write on public.order_delivery_details;
create policy order_delivery_details_write on public.order_delivery_details
for insert to authenticated
with check (public.has_module(tenant_id, 'pos'));
drop policy if exists order_delivery_details_update on public.order_delivery_details;
create policy order_delivery_details_update on public.order_delivery_details
for update to authenticated
using (public.has_module(tenant_id, 'pos'))
with check (public.has_module(tenant_id, 'pos'));
commit;
begin;
create table if not exists public.tenant_report_settings (
tenant_id uuid primary key references public.tenants(id) on delete cascade,
channel text not null default 'email' check (channel in ('email', 'telegram', 'both')),
email text,
telegram_chat_id bigint,
telegram_link_code text unique,
telegram_linked_at timestamptz,
send_hour integer not null default 22 check (send_hour between 0 and 23),
enabled boolean not null default true,
last_sent_on date,
updated_at timestamptz not null default now()
);
create index if not exists idx_tenant_report_settings_code
on public.tenant_report_settings(telegram_link_code);
alter table public.tenant_report_settings enable row level security;
drop policy if exists tenant_report_settings_read on public.tenant_report_settings;
create policy tenant_report_settings_read on public.tenant_report_settings
for select to authenticated
using (public.can_perform_action(tenant_id, 'close_shift'));
drop policy if exists tenant_report_settings_write on public.tenant_report_settings;
create policy tenant_report_settings_write on public.tenant_report_settings
for insert to authenticated
with check (public.can_perform_action(tenant_id, 'close_shift'));
drop policy if exists tenant_report_settings_update on public.tenant_report_settings;
create policy tenant_report_settings_update on public.tenant_report_settings
for update to authenticated
using (public.can_perform_action(tenant_id, 'close_shift'))
with check (public.can_perform_action(tenant_id, 'close_shift'));
create or replace function public.bind_telegram_chat(_code text, _chat_id bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
v_tenant uuid;
begin
update public.tenant_report_settings
set telegram_chat_id = _chat_id,
telegram_linked_at = now(),
updated_at = now()
where telegram_link_code = btrim(_code)
returning tenant_id into v_tenant;
if v_tenant is null then
raise exception 'كود الربط غير صحيح أو مستخدم من قبل';
end if;
return v_tenant;
end;
$function$;
revoke all on function public.bind_telegram_chat(text, bigint) from public, anon, authenticated;
grant execute on function public.bind_telegram_chat(text, bigint) to service_role;
commit;

-- Telegram owner report: hash-only token guard, one-use link codes.
begin;

create table if not exists public.telegram_report_token (
  id boolean primary key default true check (id),
  token_hash text not null,
  updated_at timestamptz not null default now()
);

alter table public.telegram_report_token enable row level security;
revoke all on public.telegram_report_token from anon, authenticated;

create or replace function public.telegram_token_ok(_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.telegram_report_token t
    where t.token_hash = encode(sha256(convert_to(coalesce(_token, ''), 'utf8')), 'hex')
  );
$function$;

revoke all on function public.telegram_token_ok(text) from anon, authenticated;

create or replace function public.telegram_due_reports(_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row record;
  v_report jsonb;
  v_refunds jsonb;
  v_out jsonb := '[]'::jsonb;
  v_today date;
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  for v_row in
    select s.tenant_id,
           s.telegram_chat_id,
           t.name,
           t.currency,
           t.timezone,
           (now() at time zone t.timezone)::date as today,
           extract(hour from (now() at time zone t.timezone))::int as hour_now,
           s.send_hour,
           (select m.user_id from public.memberships m
             where m.tenant_id = s.tenant_id and m.role = 'owner' and m.is_active
             order by m.created_at limit 1) as owner_id
    from public.tenant_report_settings s
    join public.tenants t on t.id = s.tenant_id
    where s.enabled
      and s.channel in ('telegram', 'both')
      and s.telegram_chat_id is not null
      and (s.last_sent_on is null or s.last_sent_on < (now() at time zone t.timezone)::date)
  loop
    if v_row.hour_now <> v_row.send_hour then
      continue;
    end if;
    if v_row.owner_id is null then
      continue;
    end if;
    v_today := v_row.today;

    -- The report functions read the caller from the JWT claims; act as the owner.
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', v_row.owner_id, 'role', 'authenticated')::text,
      true
    );

    v_report := public.detailed_profit_report(v_row.tenant_id, null, v_today, v_today, null);
    begin
      v_refunds := public.refunds_summary(v_row.tenant_id, null, v_today, v_today);
    exception when others then
      v_refunds := null;
    end;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'tenant_id', v_row.tenant_id,
      'chat_id', v_row.telegram_chat_id,
      'cafe_name', v_row.name,
      'currency', v_row.currency,
      'today', v_today,
      'orders_count', coalesce((v_report->'sales'->>'orders_count')::int, 0),
      'net_sales', coalesce((v_report->'sales'->>'net_sales')::numeric, 0),
      'fifo_cogs', (v_report->'costs'->>'fifo_cogs')::numeric,
      'gross_profit', (v_report->'profit'->>'gross_profit')::numeric,
      'net_profit', (v_report->'profit'->>'net_profit')::numeric,
      'uncosted_items', coalesce((v_report->'costs'->>'uncosted_items')::int, 0),
      'expenses_total', (v_report->'expenses'->>'total')::numeric,
      'refunds_amount', (v_refunds->>'amount')::numeric,
      'refunds_count', (v_refunds->>'count')::int
    ));

  end loop;

  return v_out;
end;
$function$;

create or replace function public.telegram_bind_chat(_token text, _code text, _chat_id bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;
  return public.bind_telegram_chat(_code, _chat_id);
end;
$function$;

create or replace function public.telegram_mark_sent(_token text, _tenant uuid, _day date)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;
  update public.tenant_report_settings
  set last_sent_on = _day, updated_at = now()
  where tenant_id = _tenant;
end;
$function$;

grant execute on function public.telegram_mark_sent(text, uuid, date) to anon, authenticated;
grant execute on function public.telegram_due_reports(text) to anon, authenticated;
grant execute on function public.telegram_bind_chat(text, text, bigint) to anon, authenticated;

commit;

create or replace function public.bind_telegram_chat(_code text, _chat_id bigint)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
begin
  update public.tenant_report_settings
  set telegram_chat_id = _chat_id,
      telegram_linked_at = now(),
      telegram_link_code = null,
      updated_at = now()
  where telegram_link_code = btrim(_code)
  returning tenant_id into v_tenant;

  if v_tenant is null then
    raise exception 'كود الربط غير صحيح أو مستخدم من قبل';
  end if;

  return v_tenant;
end;
$function$;

-- Two unnamed cafés on one chat were indistinguishable, because an empty tenant
-- name fell back to the same "CAFE OS" header. The tenant id short form keeps
-- each report identifiable; the name is used whenever there is one.
create or replace function public.telegram_due_reports(_token text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_row record;
  v_report jsonb;
  v_refunds jsonb;
  v_out jsonb := '[]'::jsonb;
  v_today date;
begin
  if not public.telegram_token_ok(_token) then
    raise exception 'unauthorized';
  end if;

  for v_row in
    select s.tenant_id,
           s.telegram_chat_id,
           coalesce(nullif(btrim(t.name), ''), 'كافيه ' || left(t.id::text, 8)) as name,
           t.currency,
           t.timezone,
           (now() at time zone t.timezone)::date as today,
           extract(hour from (now() at time zone t.timezone))::int as hour_now,
           s.send_hour,
           (select m.user_id from public.memberships m
             where m.tenant_id = s.tenant_id and m.role = 'owner' and m.is_active
             order by m.created_at limit 1) as owner_id
    from public.tenant_report_settings s
    join public.tenants t on t.id = s.tenant_id
    where s.enabled
      and s.channel in ('telegram', 'both')
      and s.telegram_chat_id is not null
      and (s.last_sent_on is null or s.last_sent_on < (now() at time zone t.timezone)::date)
  loop
    if v_row.hour_now <> v_row.send_hour then
      continue;
    end if;
    if v_row.owner_id is null then
      continue;
    end if;
    v_today := v_row.today;

    -- The report functions read the caller from the JWT claims; act as the owner.
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', v_row.owner_id, 'role', 'authenticated')::text,
      true
    );

    v_report := public.detailed_profit_report(v_row.tenant_id, null, v_today, v_today, null);
    begin
      v_refunds := public.refunds_summary(v_row.tenant_id, null, v_today, v_today);
    exception when others then
      v_refunds := null;
    end;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'tenant_id', v_row.tenant_id,
      'chat_id', v_row.telegram_chat_id,
      'cafe_name', v_row.name,
      'currency', v_row.currency,
      'today', v_today,
      'orders_count', coalesce((v_report->'sales'->>'orders_count')::int, 0),
      'net_sales', coalesce((v_report->'sales'->>'net_sales')::numeric, 0),
      'fifo_cogs', (v_report->'costs'->>'fifo_cogs')::numeric,
      'gross_profit', (v_report->'profit'->>'gross_profit')::numeric,
      'net_profit', (v_report->'profit'->>'net_profit')::numeric,
      'uncosted_items', coalesce((v_report->'costs'->>'uncosted_items')::int, 0),
      'expenses_total', (v_report->'expenses'->>'total')::numeric,
      'refunds_amount', (v_refunds->>'amount')::numeric,
      'refunds_count', (v_refunds->>'count')::int
    ));

  end loop;

  return v_out;
end;
$function$;

