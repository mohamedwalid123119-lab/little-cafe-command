-- Restore the purchase expense posting and the received -> cancelled reversal.
--
-- Why this is needed: 20261208040000_purchase_invoice_line_corrections.sql
-- replaced public.purchase_after_receive() with a version that only posts stock,
-- and replaced public.purchase_status_guard() with a version that refuses every
-- status change on a non-draft invoice. Since then, receiving a purchase invoice
-- increases stock and marks the invoice paid in cash but records no expense at
-- all (so expenses and profit reports miss every purchase), and cancelling a
-- received invoice is refused.
--
-- This migration restores both behaviors on top of the current stock posting:
--   * receive: stock movements (now linked to the invoice line) + the full-value
--     expense under "مشتريات خامات";
--   * cancel: the same stock reversal and a signed expense reversal the
--     20261206200620 constraint expects (reversal_of set, amount negative).

alter table public.inventory_movements
  add column if not exists purchase_item_id uuid;

create index if not exists idx_inventory_movements_purchase_item
  on public.inventory_movements(purchase_item_id)
  where purchase_item_id is not null;

-- Only the explicit received -> cancelled transition is allowed on a saved
-- invoice; the invoice itself stays frozen.
create or replace function public.purchase_status_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.status <> 'draft' then
    if new.status is distinct from old.status
       and not (old.status = 'received' and new.status = 'cancelled') then
      raise exception 'لا يمكن تعديل فاتورة شراء بعد استلامها أو إلغائها';
    end if;

    if new.total_amount is distinct from old.total_amount
       or new.branch_id is distinct from old.branch_id then
      raise exception 'لا يمكن تعديل بيانات فاتورة الشراء بعد استلامها';
    end if;
  end if;

  if new.status = 'received' and old.status = 'draft' then
    if not exists (
      select 1 from public.purchase_items where purchase_id = new.id
    ) then
      raise exception 'لا يمكن استلام فاتورة بدون أصناف';
    end if;
    new.received_at := coalesce(new.received_at, now());
  end if;

  return new;
end;
$function$;

create or replace function public.purchase_after_receive()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_expense_id uuid;
  v_item record;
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
    where pi.purchase_id = new.id
      and pi.tenant_id = new.tenant_id;

    insert into public.expenses (
      tenant_id, branch_id, category, description, amount,
      spent_at, created_by, purchase_id
    )
    values (
      new.tenant_id,
      new.branch_id,
      'مشتريات خامات',
      'فاتورة شراء ' || coalesce(new.reference_number, new.id::text),
      new.total_amount,
      new.invoice_date,
      auth.uid(),
      new.id
    );
  elsif new.status = 'cancelled' and old.status = 'received' then
    for v_item in
      select
        m.ingredient_id,
        m.quantity,
        m.unit_cost,
        l.id as cost_layer_id
      from public.inventory_movements m
      join public.inventory_cost_layers l
        on l.source_movement_id = m.id
      where m.reference_id = new.id
        and m.tenant_id = new.tenant_id
        and m.movement_type = 'purchase'
      order by m.created_at, m.id
      for update of l
    loop
      update public.inventory_cost_layers
      set remaining_quantity = 0
      where id = v_item.cost_layer_id;

      insert into public.inventory_movements (
        tenant_id, branch_id, ingredient_id, movement_type, quantity,
        unit_cost, reference_id, notes, created_by
      )
      values (
        new.tenant_id, new.branch_id, v_item.ingredient_id, 'adjustment',
        -v_item.quantity, v_item.unit_cost, new.id,
        'عكس مخزون بسبب إلغاء فاتورة شراء: ' || coalesce(new.cancellation_reason, ''),
        auth.uid()
      );
    end loop;

    select id into v_expense_id
    from public.expenses
    where purchase_id = new.id
      and tenant_id = new.tenant_id
      and reversal_of is null
    order by created_at
    limit 1;

    if v_expense_id is not null then
      insert into public.expenses (
        tenant_id, branch_id, category, description, amount,
        spent_at, created_by, reversal_of
      )
      values (
        new.tenant_id,
        new.branch_id,
        'عكس مشتريات خامات',
        'عكس فاتورة شراء ' || coalesce(new.reference_number, new.id::text)
          || ' — ' || coalesce(new.cancellation_reason, ''),
        -new.total_amount,
        (now() at time zone 'Africa/Cairo')::date,
        auth.uid(),
        v_expense_id
      );
    end if;
  end if;

  return null;
end;
$function$;
