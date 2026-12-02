-- Behavioral assertions for the multi-ticket table migration.
do $test$
declare
  v_tenant uuid := gen_random_uuid();
  v_branch uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_variant uuid := gen_random_uuid();
  v_first uuid;
  v_second uuid;
  v_third uuid;
  v_fourth uuid;
  v_paid integer;
  v_error text;
begin
  insert into public.tenants (id, prices_include_vat, vat_percent)
  values (v_tenant, false, 0);

  insert into public.branches (id, tenant_id, is_active)
  values (v_branch, v_tenant, true);

  insert into public.cash_sessions (id, tenant_id, branch_id, status)
  values (v_session, v_tenant, v_branch, 'open');

  insert into public.products (id, tenant_id, name, is_active)
  values (v_product, v_tenant, 'Test espresso', true);

  insert into public.product_variants (id, tenant_id, product_id, name, is_active, selling_price)
  values (v_variant, v_tenant, v_product, null, true, 50);

  v_first := public.create_draft_order(
    v_tenant, v_branch,
    jsonb_build_array(jsonb_build_object('variant_id', v_variant, 'quantity', 1)),
    'dine_in', 'T-1', 0, null
  );
  v_second := public.create_draft_order(
    v_tenant, v_branch,
    jsonb_build_array(jsonb_build_object('variant_id', v_variant, 'quantity', 1)),
    'dine_in', ' t-1 ', 0, null
  );

  if (select count(*) from public.orders
      where tenant_id = v_tenant and branch_id = v_branch
        and lower(btrim(table_label)) = 't-1'
        and status = 'pending' and payment_status = 'unpaid') <> 2 then
    raise exception 'Two unpaid tickets for the same normalized table were not created';
  end if;

  if (select count(*) from public.inventory_movements where tenant_id = v_tenant) <> 0 then
    raise exception 'Inventory was consumed before payment';
  end if;

  -- Make the accepted ticket first so the second ticket fails after the first
  -- pay_order call. The outer RPC must roll back both payments atomically.
  update public.orders set created_at = now() - interval '2 minutes' where id = v_first;
  update public.orders set created_at = now() - interval '1 minute' where id = v_second;
  update public.orders set barista_status = 'accepted' where id = v_first;

  begin
    perform public.pay_table_orders(v_tenant, v_branch, 'T-1', array[v_first, v_second], 'cash');
    raise exception 'TEST_EXPECTED_BARISTA_REJECTION';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_BARISTA_REJECTION' then
      raise exception 'Settlement unexpectedly succeeded with a ticket not accepted by the barista';
    end if;
    if position('قبل قبول الباريستا' in v_error) = 0 then
      raise;
    end if;
  end;

  if exists (
    select 1 from public.orders
    where id in (v_first, v_second)
      and (status <> 'pending' or payment_status <> 'unpaid')
  ) then
    raise exception 'Failed combined settlement partially paid a ticket';
  end if;

  update public.orders set barista_status = 'accepted' where id = v_second;
  v_paid := public.pay_table_orders(v_tenant, v_branch, 'T-1', array[v_first, v_second], 'cash');

  if v_paid <> 2 then
    raise exception 'Combined settlement returned an incorrect ticket count';
  end if;

  if (select count(*) from public.orders
      where id in (v_first, v_second)
        and status = 'completed'
        and payment_status = 'paid'
        and payment_method = 'cash') <> 2 then
    raise exception 'Combined settlement did not pay every ticket';
  end if;

  v_third := public.create_draft_order(
    v_tenant, v_branch,
    jsonb_build_array(jsonb_build_object('variant_id', v_variant, 'quantity', 1)),
    'dine_in', 'T-1', 0, null
  );
  v_fourth := public.create_draft_order(
    v_tenant, v_branch,
    jsonb_build_array(jsonb_build_object('variant_id', v_variant, 'quantity', 1)),
    'dine_in', 'T-1', 0, null
  );

  begin
    perform public.pay_table_orders(v_tenant, v_branch, 'T-1', array[v_third], 'cash');
    raise exception 'TEST_EXPECTED_SET_MISMATCH';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_SET_MISMATCH' then
      raise exception 'Settlement unexpectedly accepted an incomplete ticket set';
    end if;
    if position('تغيرت حالة أحد طلبات الطاولة' in v_error) = 0 then
      raise;
    end if;
  end;

  begin
    perform public.pay_table_orders(v_tenant, v_branch, 'T-1', array[v_third, v_third], 'cash');
    raise exception 'TEST_EXPECTED_DUPLICATE_REJECTION';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_DUPLICATE_REJECTION' then
      raise exception 'Settlement unexpectedly accepted duplicate ticket IDs';
    end if;
    if position('تكرار' in v_error) = 0 then
      raise;
    end if;
  end;
end
$test$;

do $assertions$
begin
  if to_regclass('public.uq_orders_one_unpaid_order_per_table') is not null then
    raise exception 'The old one-unpaid-ticket unique index still exists';
  end if;

  if to_regclass('public.idx_orders_open_table_lookup') is null then
    raise exception 'The open-table lookup index was not created';
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_lock_open_table_ticket_key'
      and not tgisinternal
  ) then
    raise exception 'The table-ticket advisory-lock trigger was not installed';
  end if;

  if has_function_privilege('anon', 'public.pay_table_orders(uuid,uuid,text,uuid[],text)', 'execute')
     or not has_function_privilege('authenticated', 'public.pay_table_orders(uuid,uuid,text,uuid[],text)', 'execute') then
    raise exception 'The table settlement RPC grants are incorrect';
  end if;

  if has_function_privilege('anon', 'public.create_draft_order(uuid,uuid,jsonb,text,text,numeric,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.create_draft_order(uuid,uuid,jsonb,text,text,numeric,text)', 'execute') then
    raise exception 'The draft-order RPC grants changed unexpectedly';
  end if;

  if has_function_privilege('anon', 'public.seed_catalog_after_tenant_insert()', 'execute')
     or has_function_privilege('authenticated', 'public.seed_catalog_after_tenant_insert()', 'execute')
     or has_function_privilege('service_role', 'public.seed_catalog_after_tenant_insert()', 'execute') then
    raise exception 'The catalog seed trigger function is still directly executable by API roles';
  end if;
end
$assertions$;

select 'POS multi-ticket database migration tests passed' as result;
