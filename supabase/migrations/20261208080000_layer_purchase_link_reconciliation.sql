-- One layer builder, not two.
--
-- The live session added purchase_item_id to inventory_cost_layers so a layer can
-- point at the purchase line it came from. That is information we want; it is not a
-- replacement for source_movement_id, which is how a layer is found again when a
-- sale is voided or a return puts stock back. A layer created from a purchase keeps
-- both links.
--
-- This also keeps the return rule: a movement that only puts stock back must not
-- open a new layer.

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
