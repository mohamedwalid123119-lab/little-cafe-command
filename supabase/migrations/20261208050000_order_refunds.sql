-- Refunds on a paid order, visible rather than netted away.
--
-- A refund marks the line that came back, keeps the amount paid in view next to
-- the amount returned, puts the stock back into the layers it came from, lands
-- the cash effect on the shift that is open now (never by reopening a closed
-- one), records who did it and when, and gives the reports a returns figure of
-- their own instead of quietly shrinking net sales.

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

-- A return puts stock back into the layers it came from, so the movement that
-- records it must not open a layer of its own. Every stock-return movement is
-- written with the note prefix 'إرجاع مخزون' (void and refund alike); skip layer
-- creation for those and let the refund add the quantity back to the original
-- layer, which keeps the FIFO order of what is left untouched.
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

-- ---------------------------------------------------------------------------
-- The refund itself
-- ---------------------------------------------------------------------------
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

  -- The money goes to the shift that is open now. A closed shift is never reopened.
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

-- Returns get their own figure in the reports.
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
