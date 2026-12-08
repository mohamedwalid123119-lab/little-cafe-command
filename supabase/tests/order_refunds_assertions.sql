-- Assertions for refunds on a paid order.
--
-- A refund has to leave a mark the owner can see: the line says how much came
-- back, the order keeps the paid amount next to it, the stock returns to the
-- layers it came from, the money lands on the open shift, the audit row exists,
-- and the reports carry a returns figure of their own.

do $refund_assert$
declare
  v_tenant uuid := '10000000-0000-0000-0000-0000000000c1';
  v_branch uuid := '20000000-0000-0000-0000-0000000000c1';
  v_owner uuid := '30000000-0000-0000-0000-0000000000c1';
  v_cashier uuid := '30000000-0000-0000-0000-0000000000c2';
  v_session uuid := '40000000-0000-0000-0000-0000000000c1';
  v_milk uuid := '50000000-0000-0000-0000-0000000000c1';
  v_recipe uuid := '60000000-0000-0000-0000-0000000000c1';
  v_product uuid := '70000000-0000-0000-0000-0000000000c1';
  v_variant uuid := '80000000-0000-0000-0000-0000000000c1';
  v_order uuid;
  v_item uuid;
  v_result jsonb;
  v_value numeric;
  v_raised boolean;
  v_summary jsonb;
begin
  perform set_config('request.jwt.claim.sub', v_owner::text, true);

  insert into public.tenants (id, name) values (v_tenant, 'Refund test cafe');
  insert into public.branches (id, tenant_id, name, is_main) values (v_branch, v_tenant, 'Main', true);
  insert into public.memberships (tenant_id, user_id, branch_id, role) values (v_tenant, v_owner, v_branch, 'owner');
  insert into public.memberships (tenant_id, user_id, branch_id, role) values (v_tenant, v_cashier, v_branch, 'cashier');
  insert into public.cash_sessions (id, tenant_id, branch_id, status) values (v_session, v_tenant, v_branch, 'open');

  insert into public.ingredients (id, tenant_id, name, kind, base_unit, purchase_unit, purchase_quantity, purchase_price, cost_per_base_unit)
  values (v_milk, v_tenant, 'حليب', 'raw', 'ml', 'l', 1, 50, 0.05);

  insert into public.recipes (id, tenant_id, name, yield_quantity, yield_unit)
  values (v_recipe, v_tenant, 'لاتيه', 1, 'pcs');

  insert into public.recipe_items (tenant_id, recipe_id, ingredient_id, quantity, unit)
  values (v_tenant, v_recipe, v_milk, 200, 'ml');

  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'قهوة');
  insert into public.product_variants (id, tenant_id, product_id, name, selling_price, recipe_id)
  values (v_variant, v_tenant, v_product, 'لاتيه', 50, v_recipe);

  insert into public.inventory_movements (tenant_id, branch_id, ingredient_id, movement_type, quantity, unit_cost, notes, created_at)
  values (v_tenant, v_branch, v_milk, 'purchase', 1000, 0.05, 'شراء', now() - interval '1 day');

  insert into public.orders (tenant_id, branch_id, cash_session_id, order_type, status, payment_status, order_number, total, barista_status, barista_preparation_status)
  values (v_tenant, v_branch, v_session, 'dine_in', 'pending', 'unpaid', 7001, 100, 'accepted', 'ready')
  returning id into v_order;

  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_variant, 'لاتيه', 2, 50)
  returning id into v_item;

  perform public.pay_order(v_order, 'cash');

  -- 1. A cashier cannot refund.
  perform set_config('request.jwt.claim.sub', v_cashier::text, true);
  v_raised := false;
  begin
    perform public.refund_order_items(
      v_order,
      jsonb_build_array(jsonb_build_object('order_item_id', v_item, 'quantity', 1)),
      'تجربة كاشير'
    );
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a cashier must not be able to refund a paid order';
  end if;

  -- 2. A refund larger than what was sold is refused.
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  v_raised := false;
  begin
    perform public.refund_order_items(
      v_order,
      jsonb_build_array(jsonb_build_object('order_item_id', v_item, 'quantity', 3)),
      'كمية أكبر من المتاح'
    );
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'refunding more than was sold must fail';
  end if;

  -- 3. One latte comes back: money, stock, line mark and audit.
  v_result := public.refund_order_items(
    v_order,
    jsonb_build_array(jsonb_build_object('order_item_id', v_item, 'quantity', 1)),
    'العميل غيّر رأيه'
  );

  if abs((v_result ->> 'amount')::numeric - 50) > 0.01 then
    raise exception 'refund amount expected 50, got %', v_result;
  end if;

  select refunded_quantity into v_value from public.order_items where id = v_item;
  if abs(v_value - 1) > 0.001 then
    raise exception 'the sold line should show 1 returned, got %', v_value;
  end if;

  select refunded_amount into v_value from public.orders where id = v_order;
  if abs(v_value - 50) > 0.01 then
    raise exception 'order refunded amount expected 50, got %', v_value;
  end if;

  select total into v_value from public.orders where id = v_order;
  if abs(v_value - 100) > 0.01 then
    raise exception 'the paid amount must stay visible as 100, got %', v_value;
  end if;

  select coalesce(sum(remaining_quantity), 0) into v_value
  from public.inventory_cost_layers
  where ingredient_id = v_milk;
  if abs(v_value - 800) > 0.001 then
    raise exception 'layers should hold 800 ml after the return, got %', v_value;
  end if;

  if not exists (
    select 1 from public.inventory_movements
    where reference_id = v_order
      and order_item_id = v_item
      and movement_type = 'adjustment'
      and quantity = 200
  ) then
    raise exception 'the returned stock was not posted back to the ledger';
  end if;

  if not exists (
    select 1 from public.action_audit_log
    where entity_type = 'order' and entity_id = v_order and action = 'refund_order_items'
  ) then
    raise exception 'the refund was not written to the audit log';
  end if;

  if not exists (
    select 1 from public.order_refunds
    where order_id = v_order and cash_session_id = v_session and amount = 50
  ) then
    raise exception 'the refund is not attached to the open shift';
  end if;

  -- 4. Reports carry the returns figure separately.
  v_summary := public.refunds_summary(v_tenant, v_branch, current_date - 1, current_date + 1);
  if abs((v_summary ->> 'amount')::numeric - 50) > 0.01 then
    raise exception 'refunds summary expected 50, got %', v_summary;
  end if;
  if (v_summary ->> 'count')::int <> 1 then
    raise exception 'refunds summary expected one refund, got %', v_summary;
  end if;

  -- 5. With the shift closed the money has nowhere to land, so the refund is refused.
  update public.cash_sessions set status = 'closed', closed_at = now() where id = v_session;
  v_raised := false;
  begin
    perform public.refund_order_items(
      v_order,
      jsonb_build_array(jsonb_build_object('order_item_id', v_item, 'quantity', 1)),
      'وردية مغلقة'
    );
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a refund with no open shift must be refused';
  end if;

  -- 6. Refunding the rest marks the order as fully refunded.
  update public.cash_sessions set status = 'open', closed_at = null where id = v_session;
  v_result := public.refund_order_items(
    v_order,
    jsonb_build_array(jsonb_build_object('order_item_id', v_item, 'quantity', 1)),
    'إرجاع الباقي'
  );
  if not (v_result ->> 'fully_refunded')::boolean then
    raise exception 'the order should be fully refunded after the second return';
  end if;
  if (select payment_status from public.orders where id = v_order) <> 'refunded' then
    raise exception 'a fully refunded order should say so';
  end if;
end
$refund_assert$;
