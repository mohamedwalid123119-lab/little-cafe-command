-- Assertions for the FIFO single-source-of-cost migration.
--
-- Everything here runs against the real recipe_consumption, FIFO consumption,
-- layer creation, pay_order and void_order functions extracted from their
-- migrations. The point of the run is that the ledger, the recipe cost card and
-- the stamped item cost all produce the same number, that a void puts the
-- layers back exactly, and that a sale that outruns stock is still refused.

do $fifo_assert$
declare
  v_tenant uuid := '10000000-0000-0000-0000-0000000000a1';
  v_branch uuid := '20000000-0000-0000-0000-0000000000a1';
  v_user uuid := '30000000-0000-0000-0000-0000000000a1';
  v_session uuid := '40000000-0000-0000-0000-0000000000a1';
  v_milk uuid := '50000000-0000-0000-0000-0000000000a1';
  v_cup uuid := '50000000-0000-0000-0000-0000000000a2';
  v_ghost uuid := '50000000-0000-0000-0000-0000000000a3';
  v_latte uuid := '60000000-0000-0000-0000-0000000000a1';
  v_espresso uuid := '60000000-0000-0000-0000-0000000000a2';
  v_ghost_recipe uuid := '60000000-0000-0000-0000-0000000000a3';
  v_product uuid := '70000000-0000-0000-0000-0000000000a1';
  v_ghost_product uuid := '70000000-0000-0000-0000-0000000000a2';
  v_var_latte uuid := '80000000-0000-0000-0000-0000000000a1';
  v_var_espresso uuid := '80000000-0000-0000-0000-0000000000a2';
  v_var_ghost uuid := '80000000-0000-0000-0000-0000000000a3';
  v_order uuid;
  v_item uuid;
  v_espresso_item uuid;
  v_cost numeric;
  v_expected numeric;
  v_before numeric;
  v_after numeric;
  v_number bigint := 5000;
  v_movements integer;
  v_raised boolean;
  v_msg text;
  v_missing boolean;
  v_stock_before numeric;
  v_stock_after numeric;
begin
  perform set_config('request.jwt.claim.sub', v_user::text, true);

  insert into public.tenants (id, name) values (v_tenant, 'FIFO test cafe');
  insert into public.branches (id, tenant_id, name, is_main) values (v_branch, v_tenant, 'Main', true);
  insert into public.memberships (tenant_id, user_id, branch_id, role) values (v_tenant, v_user, v_branch, 'owner');
  insert into public.cash_sessions (id, tenant_id, branch_id, status) values (v_session, v_tenant, v_branch, 'open');

  insert into public.ingredients (id, tenant_id, name, kind, base_unit, purchase_unit, purchase_quantity, purchase_price, cost_per_base_unit)
  values
    (v_milk, v_tenant, 'حليب', 'raw', 'ml', 'l', 1, 55, 0.055),
    (v_cup, v_tenant, 'كوب', 'packaging', 'pcs', 'pcs', 1, 1.2, 1.2),
    (v_ghost, v_tenant, 'خامة بلا طبقة', 'raw', 'g', 'kg', 1, 10, 0.01);

  insert into public.recipes (id, tenant_id, name, yield_quantity, yield_unit, waste_percent)
  values
    (v_latte, v_tenant, 'لاتيه', 1, 'pcs', 0),
    (v_espresso, v_tenant, 'إسبريسو', 1, 'pcs', 0),
    (v_ghost_recipe, v_tenant, 'وصفة بلا طبقة', 1, 'pcs', 0);

  insert into public.recipe_items (tenant_id, recipe_id, ingredient_id, quantity, unit)
  values
    (v_tenant, v_latte, v_milk, 200, 'ml'),
    (v_tenant, v_latte, v_cup, 1, 'pcs'),
    (v_tenant, v_espresso, v_milk, 100, 'ml'),
    (v_tenant, v_ghost_recipe, v_ghost, 50, 'g');

  insert into public.products (id, tenant_id, name) values
    (v_product, v_tenant, 'قهوة'),
    (v_ghost_product, v_tenant, 'منتج بلا طبقة');

  insert into public.product_variants (id, tenant_id, product_id, name, selling_price, recipe_id)
  values
    (v_var_latte, v_tenant, v_product, 'لاتيه', 50, v_latte),
    (v_var_espresso, v_tenant, v_product, 'إسبريسو', 30, v_espresso),
    (v_var_ghost, v_tenant, v_ghost_product, 'بلا طبقة', 20, v_ghost_recipe);

  -- Two milk purchases at different prices. The second is one day later so the
  -- FIFO order is decided by receipt time, as it is in production.
  insert into public.inventory_movements (tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost, notes, created_at)
  values (v_tenant, v_branch, v_milk, 'purchase', 1000, 0.05, 'شراء أول', now() - interval '2 days');
  insert into public.inventory_movements (tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost, notes, created_at)
  values (v_tenant, v_branch, v_milk, 'purchase', 1000, 0.06, 'شراء ثاني', now() - interval '1 day');
  insert into public.inventory_movements (tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost, notes, created_at)
  values (v_tenant, v_branch, v_cup, 'purchase', 100, 1.2, 'شراء أكواب', now() - interval '2 days');

  if (select count(*) from public.inventory_cost_layers where ingredient_id = v_milk) <> 2 then
    raise exception 'expected two FIFO layers for milk';
  end if;

  -- 1. The recipe cost card is FIFO, not the weighted average.
  select stock_cost_per_portion into v_cost from public.recipe_fifo_cost(v_latte);
  if abs(v_cost - 11.2) > 0.0001 then
    raise exception 'recipe FIFO cost expected 11.20, got %', v_cost;
  end if;

  select total_cost, cost_missing_layers into v_cost, v_missing
  from public.v_variant_costing where variant_id = v_var_latte;
  if abs(v_cost - 11.2) > 0.0001 then
    raise exception 'v_variant_costing.total_cost expected 11.20 (FIFO), got %', v_cost;
  end if;
  if v_missing then
    raise exception 'variant with layers must not be flagged as missing a layer';
  end if;

  -- The average would have said 0.055 x 200 + 1.20 = 12.20. Prove the card no
  -- longer follows ingredients.cost_per_base_unit.
  select round(200 * i.cost_per_base_unit + 1.2, 4) into v_expected
  from public.ingredients i where i.id = v_milk;
  if abs(v_expected - v_cost) < 0.0001 then
    raise exception 'recipe cost still equals the weighted average';
  end if;

  -- 2. A sale is stamped with the FIFO cost the ledger charged, per item.
  insert into public.orders (tenant_id, branch_id, cash_session_id, order_type, status, payment_status, order_number, barista_status, barista_preparation_status)
  values (v_tenant, v_branch, v_session, 'dine_in', 'pending', 'unpaid', v_number, 'accepted', 'ready')
  returning id into v_order;
  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_var_latte, 'لاتيه', 1, 50)
  returning id into v_item;

  perform public.pay_order(v_order, 'cash');

  select unit_cost into v_cost from public.order_items where id = v_item;
  if abs(v_cost - 11.2) > 0.0001 then
    raise exception 'stamped item cost expected 11.20, got %', v_cost;
  end if;

  select count(*), min(unit_cost) into v_movements, v_cost
  from public.inventory_movements
  where reference_id = v_order and ingredient_id = v_milk and movement_type = 'sale';
  if v_movements <> 1 then
    raise exception 'expected one milk movement for the single item, got %', v_movements;
  end if;
  if abs(v_cost - 0.05) > 0.0001 then
    raise exception 'milk sale movement cost expected the oldest layer 0.05, got %', v_cost;
  end if;

  if not exists (
    select 1
    from public.inventory_movements m
    join public.inventory_cost_allocations a on a.movement_id = m.id
    where m.reference_id = v_order
      and m.order_item_id = v_item
      and m.ingredient_id = v_milk
      and abs(a.quantity - 200) < 0.001
      and abs(a.unit_cost - 0.05) < 0.0001
  ) then
    raise exception 'milk allocation was not tied to the order item at the oldest layer';
  end if;

  -- 3. The oldest layer keeps being drawn until it is empty.
  insert into public.orders (tenant_id, branch_id, cash_session_id, order_type, status, payment_status, order_number, barista_status, barista_preparation_status)
  values (v_tenant, v_branch, v_session, 'dine_in', 'pending', 'unpaid', v_number + 1, 'accepted', 'ready')
  returning id into v_order;
  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_var_latte, 'لاتيه', 3, 50)
  returning id into v_item;
  perform public.pay_order(v_order, 'cash');
  select unit_cost into v_cost from public.order_items where id = v_item;
  if abs(v_cost - 11.2) > 0.0001 then
    raise exception 'three lattes should still cost at the first layer (11.20), got %', v_cost;
  end if;

  insert into public.orders (tenant_id, branch_id, cash_session_id, order_type, status, payment_status, order_number, barista_status, barista_preparation_status)
  values (v_tenant, v_branch, v_session, 'dine_in', 'pending', 'unpaid', v_number + 2, 'accepted', 'ready')
  returning id into v_order;
  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_var_latte, 'لاتيه', 1, 50)
  returning id into v_item;
  perform public.pay_order(v_order, 'cash');

  if (select coalesce(sum(remaining_quantity), 0) from public.inventory_cost_layers
      where ingredient_id = v_milk and abs(unit_cost - 0.05) < 0.0001) <> 0 then
    raise exception 'the first milk layer should be exhausted after 1000 ml of sales';
  end if;

  -- 4. The next sale draws at the second price.
  insert into public.orders (tenant_id, branch_id, cash_session_id, order_type, status, payment_status, order_number, barista_status, barista_preparation_status)
  values (v_tenant, v_branch, v_session, 'dine_in', 'pending', 'unpaid', v_number + 3, 'accepted', 'ready')
  returning id into v_order;
  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_var_latte, 'لاتيه', 1, 50)
  returning id into v_item;
  perform public.pay_order(v_order, 'cash');
  select unit_cost into v_cost from public.order_items where id = v_item;
  if abs(v_cost - 13.2) > 0.0001 then
    raise exception 'after the cheap layer is gone a latte should cost 13.20, got %', v_cost;
  end if;

  -- 5. Two items sharing an ingredient in one order each carry their own cost.
  insert into public.orders (tenant_id, branch_id, cash_session_id, order_type, status, payment_status, order_number, barista_status, barista_preparation_status)
  values (v_tenant, v_branch, v_session, 'dine_in', 'pending', 'unpaid', v_number + 4, 'accepted', 'ready')
  returning id into v_order;
  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_var_latte, 'لاتيه', 2, 50)
  returning id into v_item;
  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_var_espresso, 'إسبريسو', 1, 30)
  returning id into v_espresso_item;
  perform public.pay_order(v_order, 'cash');

  select unit_cost into v_cost from public.order_items where id = v_item;
  if abs(v_cost - 13.2) > 0.0001 then
    raise exception 'two lattes on the second layer expected 13.20 each, got %', v_cost;
  end if;
  select unit_cost into v_cost from public.order_items where id = v_espresso_item;
  if abs(v_cost - 6) > 0.0001 then
    raise exception 'espresso expected 6.00 from the second layer, got %', v_cost;
  end if;
  if (select count(distinct m.order_item_id) from public.inventory_movements m
      where m.reference_id = v_order and m.ingredient_id = v_milk and m.movement_type = 'sale') <> 2 then
    raise exception 'shared ingredient was not posted as one movement per item';
  end if;

  -- 6. A sale that outruns the stock is still refused.
  insert into public.orders (tenant_id, branch_id, cash_session_id, order_type, status, payment_status, order_number, barista_status, barista_preparation_status)
  values (v_tenant, v_branch, v_session, 'dine_in', 'pending', 'unpaid', v_number + 5, 'accepted', 'ready')
  returning id into v_order;
  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_var_latte, 'لاتيه', 100, 50)
  returning id into v_item;

  v_raised := false;
  begin
    perform public.pay_order(v_order, 'cash');
  exception when others then
    v_raised := true;
    v_msg := sqlerrm;
  end;
  if not v_raised then
    raise exception 'paying an order larger than stock must fail';
  end if;
  if (select payment_status from public.orders where id = v_order) <> 'unpaid' then
    raise exception 'the refused order must stay unpaid';
  end if;

  -- 7. Voiding restores the exact layers the sale consumed.
  select coalesce(sum(remaining_quantity), 0) into v_before
  from public.inventory_cost_layers where ingredient_id = v_milk;
  select coalesce(sum(quantity), 0) into v_stock_before
  from public.inventory_movements where ingredient_id = v_milk;

  select id into v_order from public.orders
  where tenant_id = v_tenant and order_number = v_number + 3;

  perform public.void_order(v_order, 'سبب اختبار');

  select coalesce(sum(remaining_quantity), 0) into v_after
  from public.inventory_cost_layers where ingredient_id = v_milk;
  if abs(v_after - (v_before + 200)) > 0.001 then
    raise exception 'void should return 200 ml to the layers: before %, after %', v_before, v_after;
  end if;

  select coalesce(sum(quantity), 0) into v_stock_after
  from public.inventory_movements where ingredient_id = v_milk;
  if abs(v_stock_after - (v_stock_before + 200)) > 0.001 then
    raise exception 'void should return the physical stock (+200 ml): before %, after %', v_stock_before, v_stock_after;
  end if;

  if (select status from public.orders where id = v_order) <> 'cancelled' then
    raise exception 'voided order was not cancelled';
  end if;

  if (select count(*) from public.inventory_cost_layers where ingredient_id = v_milk) <> 2 then
    raise exception 'void must not create a new cost layer';
  end if;

  -- 8. An ingredient with no layer is reported, never priced at the average.
  select stock_cost_per_portion, missing_layers into v_cost, v_missing
  from public.recipe_fifo_cost(v_ghost_recipe);
  if not v_missing then
    raise exception 'a recipe whose ingredient has no layer must be flagged';
  end if;
  if v_cost <> 0 then
    raise exception 'a recipe with no layer must not be costed, got %', v_cost;
  end if;

  select cost_missing_layers into v_missing from public.v_variant_costing where variant_id = v_var_ghost;
  if not v_missing then
    raise exception 'v_variant_costing did not flag the missing layer';
  end if;

  if (select has_layer from public.v_ingredient_cost_fifo where ingredient_id = v_ghost) then
    raise exception 'v_ingredient_cost_fifo reported a layer for an ingredient without one';
  end if;
  if (select next_unit_cost from public.v_ingredient_cost_fifo where ingredient_id = v_milk) <> 0.06 then
    raise exception 'v_ingredient_cost_fifo should report the oldest remaining layer cost 0.06 for milk';
  end if;
end
$fifo_assert$;
