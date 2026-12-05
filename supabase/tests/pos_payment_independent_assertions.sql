-- Verify that cashier collection is independent from barista acceptance.
-- Runs only against the isolated PostgreSQL fixture in GitHub Actions.
do $payment_independence$
declare
  v_tenant uuid := gen_random_uuid();
  v_branch uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_variant uuid := gen_random_uuid();
  v_single uuid := gen_random_uuid();
  v_reject uuid := gen_random_uuid();
  v_cancel uuid := gen_random_uuid();
  v_table_one uuid := gen_random_uuid();
  v_table_two uuid := gen_random_uuid();
  v_paid_count integer;
  v_error text;
begin
  if not (
    select p.prosecdef
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'pay_table_orders'
      and pg_get_function_identity_arguments(p.oid) = '_tenant uuid, _branch uuid, _table_label text, _order_ids uuid[], _payment_method text'
  ) then
    raise exception 'pay_table_orders must execute with definer privileges after internal authorization checks';
  end if;

  insert into public.tenants (id, prices_include_vat, vat_percent)
  values (v_tenant, false, 0);
  insert into public.branches (id, tenant_id, is_active)
  values (v_branch, v_tenant, true);
  insert into public.cash_sessions (id, tenant_id, branch_id, status)
  values (v_session, v_tenant, v_branch, 'open');
  insert into public.memberships (tenant_id, user_id, role, branch_id, is_active)
  values
    (v_tenant, auth.uid(), 'owner', v_branch, true),
    (v_tenant, auth.uid(), 'barista', v_branch, true);
  insert into public.products (id, tenant_id, name, is_active)
  values (v_product, v_tenant, 'Payment independence test', true);
  insert into public.product_variants (id, tenant_id, product_id, name, is_active, selling_price)
  values (v_variant, v_tenant, v_product, null, true, 25);

  -- A sent order can be collected before the barista accepts it.
  insert into public.orders (
    id, tenant_id, branch_id, cash_session_id, order_type, status,
    total, payment_status, barista_status, barista_preparation_status,
    created_by, order_number
  ) values (
    v_single, v_tenant, v_branch, v_session, 'takeaway', 'pending',
    25, 'unpaid', 'sent', 'queued', auth.uid(), 9001
  );
  insert into public.order_items (
    tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price
  ) values (
    v_tenant, v_single, v_product, v_variant, 'Payment independence test', 1, 25
  );

  perform public.pay_order(v_single, 'cash');

  if not exists (
    select 1 from public.orders
    where id = v_single and payment_status = 'paid'
      and status = 'pending' and barista_status = 'sent'
  ) then
    raise exception 'Cashier payment did not complete independently of barista acceptance';
  end if;

  -- The barista must still see and accept the already-paid order.
  perform public.respond_to_barista_order(v_single, 'accepted', null);

  if (select barista_preparation_status from public.orders where id = v_single) <> 'preparing' then
    raise exception 'Barista could not accept an already-paid pending order';
  end if;

  perform public.set_barista_preparation_status(v_single, 'ready');

  if not exists (
    select 1 from public.orders
    where id = v_single and payment_status = 'paid'
      and status = 'completed' and barista_preparation_status = 'ready'
  ) then
    raise exception 'Paid order was not completed when barista marked it ready';
  end if;

  -- A paid order cannot be rejected after collection; it needs manager refund handling.
  insert into public.orders (
    id, tenant_id, branch_id, cash_session_id, order_type, status,
    total, payment_status, barista_status, barista_preparation_status,
    created_by, order_number
  ) values (
    v_reject, v_tenant, v_branch, v_session, 'takeaway', 'pending',
    25, 'unpaid', 'sent', 'queued', auth.uid(), 9002
  );
  insert into public.order_items (
    tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price
  ) values (
    v_tenant, v_reject, v_product, v_variant, 'Payment independence test', 1, 25
  );
  perform public.pay_order(v_reject, 'cash');

  begin
    perform public.respond_to_barista_order(v_reject, 'rejected', 'Unavailable');
    raise exception 'TEST_EXPECTED_PAID_REJECTION_BLOCK';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_PAID_REJECTION_BLOCK' then
      raise exception 'Barista was allowed to reject an already-paid order';
    end if;
    if position('الفاتورة محصلة بالفعل' in v_error) = 0 then
      raise;
    end if;
  end;

  -- A paid order still waiting for barista acceptance can be voided by management.
  insert into public.orders (
    id, tenant_id, branch_id, cash_session_id, order_type, status,
    total, payment_status, barista_status, barista_preparation_status,
    created_by, order_number
  ) values (
    v_cancel, v_tenant, v_branch, v_session, 'takeaway', 'pending',
    25, 'unpaid', 'sent', 'queued', auth.uid(), 9003
  );
  insert into public.order_items (
    tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price
  ) values (
    v_tenant, v_cancel, v_product, v_variant, 'Payment independence test', 1, 25
  );
  perform public.pay_order(v_cancel, 'cash');
  perform public.soft_delete_order(v_cancel, 'Customer cancellation');
  if not exists (
    select 1 from public.orders
    where id = v_cancel and status = 'cancelled'
      and payment_status = 'paid' and deleted_at is not null
  ) then
    raise exception 'Manager could not cancel and void a paid order still waiting for the barista';
  end if;

  -- Combined table settlement also works while every ticket is still waiting.
  insert into public.orders (
    id, tenant_id, branch_id, cash_session_id, order_type, status,
    total, payment_status, barista_status, barista_preparation_status,
    table_label, created_by, order_number
  ) values
    (v_table_one, v_tenant, v_branch, v_session, 'dine_in', 'pending',
     25, 'unpaid', 'sent', 'queued', 'T-90', auth.uid(), 9010),
    (v_table_two, v_tenant, v_branch, v_session, 'dine_in', 'pending',
     25, 'unpaid', 'sent', 'queued', 'T-90', auth.uid(), 9011);

  insert into public.order_items (
    tenant_id, order_id, product_id, variant_id, product_name, quantity, unit_price
  ) values
    (v_tenant, v_table_one, v_product, v_variant, 'Payment independence test', 1, 25),
    (v_tenant, v_table_two, v_product, v_variant, 'Payment independence test', 1, 25);

  v_paid_count := public.pay_table_orders(
    v_tenant, v_branch, 'T-90', array[v_table_one, v_table_two], 'cash'
  );

  if v_paid_count <> 2 or (
    select count(*) from public.orders
    where id in (v_table_one, v_table_two)
      and payment_status = 'paid' and status = 'pending'
  ) <> 2 then
    raise exception 'Table collection remained dependent on barista acceptance';
  end if;
end
$payment_independence$;

select 'POS payment independence tests passed' as result;
