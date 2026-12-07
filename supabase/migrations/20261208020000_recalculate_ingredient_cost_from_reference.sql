-- Recalculate one ingredient's cost from its reference purchase price.
--
-- Why this is needed: since 20261206170000, an ingredient that has a received
-- purchase keeps its ledger-derived cost, and the reference price fields are
-- deliberately ignored on ordinary edits. That is right for invoices, but it
-- leaves an owner with no way to correct a cost basis that came from a wrong or
-- outdated invoice line: he edits the price to the real one, saves, and the
-- number on the recipes does not move. The 8oz cup is exactly this case: the
-- invoice line says 240 pcs at 3.75 (900 EGP) while his reference price is
-- 1.20, so the cup keeps costing 3.695 in every recipe.
--
-- This adds one explicit, audited action instead of changing the trigger:
-- cost_per_base_unit = purchase_price / (purchase_quantity × unit factor),
-- written with the purchase-cost override on, recorded in
-- ingredient_cost_history as source_type = 'reference_recalculate', and every
-- recipe that uses the ingredient is recalculated.

create or replace function public.recalculate_ingredient_cost_from_reference(
  _ingredient uuid
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_row public.ingredients%rowtype;
  v_factor numeric;
  v_old numeric(20,8);
  v_new numeric(20,8);
  v_recipe uuid;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select * into v_row
  from public.ingredients
  where id = _ingredient
  for update;

  if not found then
    raise exception 'الخامة غير موجودة';
  end if;

  if not public.can_write(v_row.tenant_id, 'inventory') then
    raise exception 'ليس لديك صلاحية تعديل تكلفة الخامات';
  end if;

  select u.factor_to_base into v_factor
  from public.units u
  where u.code = v_row.purchase_unit;

  if v_factor is null or v_factor <= 0 then
    raise exception 'وحدة الشراء غير معروفة';
  end if;

  v_old := v_row.cost_per_base_unit;
  v_new := round(
    v_row.purchase_price / nullif(v_row.purchase_quantity * v_factor, 0),
    8
  );

  if v_new is null or v_new <= 0 then
    raise exception 'سعر المرجع أو كمية الشراء غير صحيحة';
  end if;

  if v_new is not distinct from v_old then
    return v_new;
  end if;

  -- The purchase-cost override keeps the ledger trigger from restoring the old
  -- cost; the history row and the recipe cascade are written here instead,
  -- exactly as the purchase-cancellation routines already do.
  perform set_config('cafeos.purchase_cost_write', 'on', true);
  update public.ingredients
  set cost_per_base_unit = v_new,
      updated_at = now()
  where id = _ingredient;
  perform set_config('cafeos.purchase_cost_write', 'off', true);

  insert into public.ingredient_cost_history (
    tenant_id, ingredient_id,
    old_purchase_price, new_purchase_price,
    old_purchase_quantity, new_purchase_quantity,
    old_purchase_unit, new_purchase_unit,
    old_cost_per_base_unit, new_cost_per_base_unit,
    changed_by, source_type
  )
  values (
    v_row.tenant_id, _ingredient,
    v_row.purchase_price, v_row.purchase_price,
    v_row.purchase_quantity, v_row.purchase_quantity,
    v_row.purchase_unit, v_row.base_unit,
    v_old, v_new,
    v_uid, 'reference_recalculate'
  );

  for v_recipe in
    select distinct ri.recipe_id
    from public.recipe_items ri
    where ri.ingredient_id = _ingredient
  loop
    perform public.recalc_recipe(v_recipe, 'ingredient_cost_recalculated');
  end loop;

  return v_new;
end;
$function$;

revoke all on function public.recalculate_ingredient_cost_from_reference(uuid)
  from public, anon;
grant execute on function public.recalculate_ingredient_cost_from_reference(uuid)
  to authenticated;
