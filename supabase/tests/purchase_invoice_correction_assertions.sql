-- Assertions for correcting a line on a received purchase invoice.
--
-- The invoice is what created the cost layer, so the correction has to move the
-- layer, the ingredient reference cost, every recipe that uses it, and leave an
-- audit row - while refusing anyone who is not the owner or a manager, and
-- never rewriting stock that has already been consumed.

do $invoice_assert$
declare
  v_tenant uuid := '10000000-0000-0000-0000-0000000000b1';
  v_branch uuid := '20000000-0000-0000-0000-0000000000b1';
  v_owner uuid := '30000000-0000-0000-0000-0000000000b1';
  v_cashier uuid := '30000000-0000-0000-0000-0000000000b2';
  v_session uuid := '40000000-0000-0000-0000-0000000000b1';
  v_cup uuid := '50000000-0000-0000-0000-0000000000b1';
  v_recipe uuid := '60000000-0000-0000-0000-0000000000b1';
  v_product uuid := '70000000-0000-0000-0000-0000000000b1';
  v_variant uuid := '80000000-0000-0000-0000-0000000000b1';
  v_purchase uuid;
  v_item uuid;
  v_purchase2 uuid;
  v_item_keep uuid;
  v_item_drop uuid;
  v_layer public.inventory_cost_layers%rowtype;
  v_result jsonb;
  v_cost numeric;
  v_raised boolean;
  v_audit integer;
  v_movement uuid;
begin
  perform set_config('request.jwt.claim.sub', v_owner::text, true);

  insert into public.tenants (id, name) values (v_tenant, 'Invoice test cafe');
  insert into public.branches (id, tenant_id, name, is_main) values (v_branch, v_tenant, 'Main', true);
  insert into public.memberships (tenant_id, user_id, branch_id, role) values (v_tenant, v_owner, v_branch, 'owner');
  insert into public.memberships (tenant_id, user_id, branch_id, role) values (v_tenant, v_cashier, v_branch, 'cashier');
  insert into public.cash_sessions (id, tenant_id, branch_id, status) values (v_session, v_tenant, v_branch, 'open');

  insert into public.ingredients (id, tenant_id, name, kind, base_unit, purchase_unit, purchase_quantity, purchase_price, cost_per_base_unit)
  values (v_cup, v_tenant, 'كوب 8 أونصة', 'packaging', 'pcs', 'pcs', 1, 3.75, 3.75);

  insert into public.recipes (id, tenant_id, name, yield_quantity, yield_unit)
  values (v_recipe, v_tenant, 'لاتيه', 1, 'pcs');

  insert into public.recipe_items (tenant_id, recipe_id, ingredient_id, quantity, unit)
  values (v_tenant, v_recipe, v_cup, 1, 'pcs');

  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'قهوة');
  insert into public.product_variants (id, tenant_id, product_id, name, selling_price, recipe_id)
  values (v_variant, v_tenant, v_product, 'لاتيه', 50, v_recipe);

  perform public.recalc_recipe(v_recipe, 'setup');

  -- A received invoice: 240 cups at 3.75, the wrong price that started all this.
  insert into public.purchases (tenant_id, branch_id, status, reference_number)
  values (v_tenant, v_branch, 'draft', 'INV-1')
  returning id into v_purchase;

  insert into public.purchase_items (tenant_id, purchase_id, ingredient_id, quantity, unit_cost)
  values (v_tenant, v_purchase, v_cup, 240, 3.75)
  returning id into v_item;

  update public.purchases set status = 'received' where id = v_purchase;

  select l.* into v_layer
  from public.inventory_cost_layers l
  join public.inventory_movements m on m.id = l.source_movement_id
  where m.purchase_item_id = v_item;

  if v_layer.id is null then
    raise exception 'receiving did not create a layer tied to the invoice line';
  end if;
  if abs(v_layer.unit_cost - 3.75) > 0.0001 then
    raise exception 'layer cost expected 3.75, got %', v_layer.unit_cost;
  end if;

  perform public.recalc_recipe(v_recipe, 'setup');
  select cost_per_portion into v_cost from public.recipes where id = v_recipe;
  if abs(v_cost - 3.75) > 0.0001 then
    raise exception 'setup: recipe should start at 3.75, got %', v_cost;
  end if;

  -- 1. A cashier cannot correct the invoice, and the refusal comes from the database.
  perform set_config('request.jwt.claim.sub', v_cashier::text, true);
  v_raised := false;
  begin
    perform public.apply_purchase_invoice_line_correction(v_item, 240, 1.20, 'تصحيح السعر');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a cashier must not be able to correct a purchase invoice line';
  end if;

  -- 2. The preview shows the impact without changing anything.
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  v_result := public.preview_purchase_invoice_line_correction(v_item, 240, 1.20, 'معاينة');

  select cost_per_portion into v_cost from public.recipes where id = v_recipe;
  if abs(v_cost - 3.75) > 0.0001 then
    raise exception 'the preview must not touch the recipe, got %', v_cost;
  end if;
  if abs((v_result -> 'recipes' -> 0 ->> 'after')::numeric - 1.20) > 0.0001 then
    raise exception 'the preview should show the recipe falling to 1.20, got %', v_result;
  end if;
  if abs((v_result -> 'recipes' -> 0 ->> 'before')::numeric - 3.75) > 0.0001 then
    raise exception 'the preview should show the recipe starting at 3.75, got %', v_result;
  end if;

  select l.unit_cost into v_cost
  from public.inventory_cost_layers l
  join public.inventory_movements m on m.id = l.source_movement_id
  where m.purchase_item_id = v_item;
  if abs(v_cost - 3.75) > 0.0001 then
    raise exception 'the preview must not touch the layer, got %', v_cost;
  end if;

  -- 3. The correction moves the layer, the ingredient, the recipe and the total.
  v_result := public.apply_purchase_invoice_line_correction(v_item, 240, 1.20, 'السعر الصحيح للكوب');

  select l.* into v_layer
  from public.inventory_cost_layers l
  join public.inventory_movements m on m.id = l.source_movement_id
  where m.purchase_item_id = v_item;
  if abs(v_layer.unit_cost - 1.20) > 0.0001 then
    raise exception 'layer cost after correction expected 1.20, got %', v_layer.unit_cost;
  end if;
  if abs(v_layer.remaining_quantity - 240) > 0.001 then
    raise exception 'layer remaining expected 240, got %', v_layer.remaining_quantity;
  end if;

  select cost_per_base_unit into v_cost from public.ingredients where id = v_cup;
  if abs(v_cost - 1.20) > 0.0001 then
    raise exception 'ingredient reference cost expected 1.20, got %', v_cost;
  end if;

  select cost_per_portion into v_cost from public.recipes where id = v_recipe;
  if abs(v_cost - 1.20) > 0.0001 then
    raise exception 'recipe cost expected 1.20 after correction, got %', v_cost;
  end if;

  select total_amount into v_cost from public.purchases where id = v_purchase;
  if abs(v_cost - 288) > 0.01 then
    raise exception 'purchase total expected 288, got %', v_cost;
  end if;

  select count(*) into v_audit
  from public.action_audit_log
  where entity_type = 'purchase' and entity_id = v_purchase and action = 'purchase_invoice_correct_line';
  if v_audit <> 1 then
    raise exception 'expected one audit row for the correction, got %', v_audit;
  end if;

  if (select before_data ->> 'unit_cost' from public.action_audit_log
      where entity_type = 'purchase' and entity_id = v_purchase
      order by created_at desc limit 1) <> '3.7500' then
    raise exception 'audit row did not keep the old unit cost';
  end if;

  -- 4. Consumed stock is never rewritten.
  insert into public.inventory_movements (tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost, reference_id, notes)
  values (v_tenant, v_branch, v_cup, 'waste', -10, 1.20, null, 'هالك تجربة')
  returning id into v_movement;

  v_raised := false;
  begin
    perform public.apply_purchase_invoice_line_correction(v_item, 5, 1.20, 'تقليل تحت المستهلك');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'the quantity must not drop below what was already consumed';
  end if;

  v_result := public.apply_purchase_invoice_line_correction(v_item, 300, 1.20, 'زيادة الكمية');

  select l.* into v_layer
  from public.inventory_cost_layers l
  join public.inventory_movements m on m.id = l.source_movement_id
  where m.purchase_item_id = v_item;
  if abs(v_layer.original_quantity - 300) > 0.001 then
    raise exception 'layer original expected 300, got %', v_layer.original_quantity;
  end if;
  if abs(v_layer.remaining_quantity - 290) > 0.001 then
    raise exception 'layer remaining expected 290 (300 minus the 10 consumed), got %', v_layer.remaining_quantity;
  end if;
  if abs((v_result ->> 'consumed')::numeric - 10) > 0.001 then
    raise exception 'the result should report 10 consumed, got %', v_result;
  end if;

  -- 5. A line that has left stock cannot be deleted.
  v_raised := false;
  begin
    perform public.remove_purchase_invoice_line(v_item, 'حذف بند مستهلك');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a consumed line must not be removable';
  end if;

  -- 6. An untouched line can be removed, and the layer and movement go with it.
  insert into public.purchases (tenant_id, branch_id, status, reference_number)
  values (v_tenant, v_branch, 'draft', 'INV-2')
  returning id into v_purchase2;

  insert into public.purchase_items (tenant_id, purchase_id, ingredient_id, quantity, unit_cost)
  values (v_tenant, v_purchase2, v_cup, 50, 1.30)
  returning id into v_item_keep;

  insert into public.purchase_items (tenant_id, purchase_id, ingredient_id, quantity, unit_cost)
  values (v_tenant, v_purchase2, v_cup, 70, 1.40)
  returning id into v_item_drop;

  update public.purchases set status = 'received' where id = v_purchase2;

  if (select count(*) from public.inventory_cost_layers l
      join public.inventory_movements m on m.id = l.source_movement_id
      where m.purchase_item_id = v_item_drop) <> 1 then
    raise exception 'the second invoice line did not get its own layer';
  end if;

  v_result := public.remove_purchase_invoice_line(v_item_drop, 'بند مكرر بالخطأ');

  if exists (select 1 from public.purchase_items where id = v_item_drop) then
    raise exception 'the removed line is still in the invoice';
  end if;
  if exists (
    select 1 from public.inventory_cost_layers l
    join public.inventory_movements m on m.id = l.source_movement_id
    where m.purchase_item_id = v_item_drop
  ) then
    raise exception 'the removed line left its cost layer behind';
  end if;
  select total_amount into v_cost from public.purchases where id = v_purchase2;
  if abs(v_cost - 65) > 0.01 then
    raise exception 'purchase total after removal expected 65, got %', v_cost;
  end if;

  -- 7. The invoice is still frozen for ordinary edits.
  v_raised := false;
  begin
    update public.purchase_items set unit_cost = 9 where id = v_item_keep;
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a received invoice must still refuse ordinary edits';
  end if;
end
$invoice_assert$;
