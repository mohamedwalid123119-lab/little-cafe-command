-- Assertions for split payment: one order, more than one method.
--
-- The parts must add up to the order total, a role without the collect_payment
-- permission must be refused inside the database, and what was collected has to
-- be readable afterwards per method so the cash part can be reconciled on its own.

do $split_assert$
declare
  v_tenant uuid := '10000000-0000-0000-0000-0000000000e1';
  v_branch uuid := '20000000-0000-0000-0000-0000000000e1';
  v_owner uuid := '30000000-0000-0000-0000-0000000000e1';
  v_barista uuid := '30000000-0000-0000-0000-0000000000e2';
  v_captain uuid := '30000000-0000-0000-0000-0000000000e3';
  v_session uuid := '40000000-0000-0000-0000-0000000000e1';
  v_product uuid := '70000000-0000-0000-0000-0000000000e1';
  v_variant uuid := '80000000-0000-0000-0000-0000000000e1';
  v_order uuid;
  v_raised boolean;
  v_method text;
  v_status text;
  v_cash numeric;
  v_card numeric;
  v_rows integer;
begin
  perform set_config('request.jwt.claim.sub', v_owner::text, true);

  insert into public.tenants (id, name) values (v_tenant, 'Split payment test cafe');
  insert into public.branches (id, tenant_id, name, is_main) values (v_branch, v_tenant, 'Main', true);
  insert into public.memberships (tenant_id, user_id, branch_id, role) values (v_tenant, v_owner, v_branch, 'owner');
  insert into public.memberships (tenant_id, user_id, branch_id, role) values (v_tenant, v_barista, v_branch, 'barista');
  insert into public.memberships (tenant_id, user_id, branch_id, role) values (v_tenant, v_captain, v_branch, 'captain');
  insert into public.cash_sessions (id, tenant_id, branch_id, status) values (v_session, v_tenant, v_branch, 'open');

  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'قهوة');
  insert into public.product_variants (id, tenant_id, product_id, name, selling_price)
  values (v_variant, v_tenant, v_product, 'أمريكانو', 100);

  insert into public.orders (tenant_id, branch_id, cash_session_id, order_type, status, payment_status, order_number, total, barista_status, barista_preparation_status)
  values (v_tenant, v_branch, v_session, 'dine_in', 'pending', 'unpaid', 7101, 100, 'accepted', 'ready')
  returning id into v_order;

  insert into public.order_items (tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price)
  values (v_tenant, v_order, v_product, v_variant, 'أمريكانو', 2, 50);

  -- 1. Parts that do not add up to the total are refused.
  v_raised := false;
  begin
    perform public.pay_order_split(
      v_order,
      jsonb_build_array(
        jsonb_build_object('method', 'cash', 'amount', 60),
        jsonb_build_object('method', 'card', 'amount', 30)
      )
    );
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a split that does not equal the order total must be refused';
  end if;

  -- 2. A role without collect_payment is refused inside the database.
  perform set_config('request.jwt.claim.sub', v_barista::text, true);
  v_raised := false;
  begin
    perform public.pay_order_split(
      v_order,
      jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 100))
    );
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a barista must not be able to collect payment';
  end if;

  -- 2b. A captain cannot collect payment either.
  perform set_config('request.jwt.claim.sub', v_captain::text, true);
  v_raised := false;
  begin
    perform public.pay_order_split(
      v_order,
      jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 100))
    );
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'a captain must not be able to collect payment';
  end if;

  -- 3. A correct split is accepted and both parts are stored.
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform public.pay_order_split(
    v_order,
    jsonb_build_array(
      jsonb_build_object('method', 'cash', 'amount', 60),
      jsonb_build_object('method', 'card', 'amount', 40)
    )
  );

  select payment_method, payment_status into v_method, v_status
  from public.orders where id = v_order;

  if v_method <> 'split' then
    raise exception 'the order should be marked as split, got %', v_method;
  end if;
  if v_status <> 'paid' then
    raise exception 'the order should be paid, got %', v_status;
  end if;

  select count(*) into v_rows from public.order_payments where order_id = v_order;
  if v_rows <> 2 then
    raise exception 'two payment parts expected, got %', v_rows;
  end if;

  select coalesce(sum(amount), 0) into v_cash
  from public.order_payments where order_id = v_order and method = 'cash';
  select coalesce(sum(amount), 0) into v_card
  from public.order_payments where order_id = v_order and method = 'card';

  if v_cash <> 60 or v_card <> 40 then
    raise exception 'the parts should be 60 cash and 40 card, got % and %', v_cash, v_card;
  end if;

  if not exists (
    select 1 from public.order_payments
    where order_id = v_order and cash_session_id = v_session
  ) then
    raise exception 'the payment parts must be tied to the open shift';
  end if;

  -- 4. Paying the same order twice is refused.
  v_raised := false;
  begin
    perform public.pay_order_split(
      v_order,
      jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 100))
    );
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'an already paid order must not be paid again';
  end if;
end;
$split_assert$;
