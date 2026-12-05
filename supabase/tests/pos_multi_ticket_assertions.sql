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

  insert into public.memberships (tenant_id, user_id, role, branch_id, is_active)
  values (v_tenant, auth.uid(), 'owner', v_branch, true);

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
  update public.orders set barista_preparation_status = 'ready' where id = v_first;

  begin
    perform public.pay_table_orders(v_tenant, v_branch, 'T-1', array[v_first, v_second], 'cash');
    raise exception 'TEST_EXPECTED_BARISTA_REJECTION';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_BARISTA_REJECTION' then
      raise exception 'Settlement unexpectedly succeeded with a ticket not accepted by the barista';
    end if;
    if position('قبل انتهاء تحضير' in v_error) = 0 then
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

  begin
    perform public.pay_table_orders(v_tenant, v_branch, ' t-1 ', array[v_first, v_second], 'cash');
    raise exception 'TEST_EXPECTED_PREPARATION_ROLLBACK';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_PREPARATION_ROLLBACK' then
      raise exception 'Table settlement accepted an order still being prepared';
    end if;
    if position('قبل انتهاء تحضير' in v_error) = 0 then
      raise;
    end if;
  end;

  if exists (
    select 1 from public.orders
    where id in (v_first, v_second)
      and (status <> 'pending' or payment_status <> 'unpaid')
  ) then
    raise exception 'Partial payment was committed after preparation gate failed';
  end if;

  update public.orders set barista_preparation_status = 'ready' where id in (v_first, v_second);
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

do $qr_menu_test$
declare
  v_tenant uuid := gen_random_uuid();
  v_branch uuid := gen_random_uuid();
  v_plan uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_category uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_variant uuid := gen_random_uuid();
  v_token jsonb;
  v_token_id uuid;
  v_public_menu jsonb;
  v_order jsonb;
  v_order_id uuid;
  v_error text;
  v_rate_iteration integer;
begin
  insert into public.tenants (id, name, currency, status, prices_include_vat, vat_percent)
  values (v_tenant, 'QR Fixture Cafe', 'EGP', 'active', false, 14);

  insert into public.branches (id, tenant_id, name, is_active)
  values (v_branch, v_tenant, 'Main Branch', true);

  insert into public.subscription_plans (id, features)
  values (v_plan, '{"qr_menu": true}'::jsonb);

  insert into public.subscriptions (tenant_id, plan_id, status, current_period_end, plan_snapshot)
  values (
    v_tenant, v_plan, 'active', now() + interval '30 days',
    '{"features":{"qr_menu":true}}'::jsonb
  );

  insert into public.memberships (tenant_id, user_id, role, branch_id, is_active)
  values
    (v_tenant, auth.uid(), 'owner', v_branch, true),
    (v_tenant, auth.uid(), 'barista', v_branch, true);

  insert into public.cash_sessions (id, tenant_id, branch_id, status)
  values (v_session, v_tenant, v_branch, 'open');

  insert into public.categories (id, tenant_id, name, name_en, sort_order, is_active)
  values (v_category, v_tenant, 'قهوة', 'Coffee', 1, true);

  insert into public.products (id, tenant_id, category_id, name, name_en, description, description_en, is_active, sort_order)
  values (v_product, v_tenant, v_category, 'لاتيه', 'Latte', 'قهوة بالحليب', 'Coffee with milk', true, 1);

  insert into public.product_variants (id, tenant_id, product_id, name, name_en, temperature, is_active, selling_price, sort_order)
  values (v_variant, v_tenant, v_product, 'وسط ساخن', 'Medium Hot', 'hot', true, 50, 1);

  v_token := public.create_public_menu_token(v_tenant, v_branch, 'T-QR-1');
  v_token_id := (v_token ->> 'token')::uuid;

  v_public_menu := public.get_public_menu(v_token_id);
  if v_public_menu ->> 'tenant_name' <> 'QR Fixture Cafe'
     or v_public_menu ->> 'table_label' <> 'T-QR-1'
     or v_public_menu -> 'products' -> 0 ->> 'name_en' <> 'Latte'
     or v_public_menu -> 'products' -> 0 ->> 'category_name_en' <> 'Coffee'
     or jsonb_array_length(v_public_menu -> 'products') <> 1 then
    raise exception 'Public menu did not return the token cafe and active product';
  end if;

  v_order := public.submit_public_menu_order(
    v_token_id,
    jsonb_build_array(jsonb_build_object(
      'variant_id', v_variant,
      'quantity', 2,
      'notes', 'No sugar',
      'price', 0
    )),
    'Customer note'
  );
  v_order_id := (v_order ->> 'order_id')::uuid;

  if (v_order ->> 'total')::numeric <> 114 then
    raise exception 'Public ordering did not recalculate server-side VAT and price';
  end if;

  if not exists (
    select 1 from public.orders
    where id = v_order_id
      and tenant_id = v_tenant
      and branch_id = v_branch
      and cash_session_id = v_session
      and status = 'pending'
      and payment_status = 'unpaid'
      and order_source = 'qr'
      and online_order_status = 'awaiting_cashier'
      and barista_status = 'not_sent'
      and sent_to_barista_at is null
      and table_label = 'T-QR-1'
  ) then
    raise exception 'Public order did not enter the cashier/barista workflow correctly';
  end if;

  if not exists (
    select 1 from public.order_items
    where order_id = v_order_id
      and variant_id = v_variant
      and quantity = 2
      and unit_price = 50
      and line_total = 100
      and notes = 'No sugar'
  ) then
    raise exception 'Public order item price or notes were not stored correctly';
  end if;

  if exists (
    select 1 from public.inventory_movements
    where tenant_id = v_tenant
  ) then
    raise exception 'QR order consumed inventory before payment';
  end if;

  begin
    perform public.submit_public_menu_order(
      v_token_id,
      jsonb_build_array(jsonb_build_object('variant_id', v_variant, 'quantity', 1)),
      null
    );
    raise exception 'TEST_EXPECTED_QR_RATE_LIMIT';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_QR_RATE_LIMIT' then
      raise exception 'QR token accepted a duplicate immediate order';
    end if;
    if position('انتظر لحظات' in v_error) = 0 then
      raise;
    end if;
  end;


  -- Exercise the rolling one-minute counter independently of the existing
  -- ten-second duplicate cooldown.
  alter table public.public_menu_tokens disable trigger trg_public_menu_token_cooldown;

  for v_rate_iteration in 1..9 loop
    update public.public_menu_tokens
    set last_order_at = now() - interval '3 seconds'
    where token = v_token_id;

    perform public.submit_public_menu_order(
      v_token_id,
      jsonb_build_array(jsonb_build_object('variant_id', v_variant, 'quantity', 1)),
      null
    );
  end loop;

  update public.public_menu_tokens
  set last_order_at = now() - interval '3 seconds'
  where token = v_token_id;

  begin
    perform public.submit_public_menu_order(
      v_token_id,
      jsonb_build_array(jsonb_build_object('variant_id', v_variant, 'quantity', 1)),
      null
    );
    raise exception 'TEST_EXPECTED_QR_BURST_LIMIT';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_QR_BURST_LIMIT' then
      raise exception 'QR token accepted more than ten orders in one minute';
    end if;
    if position('الحد المسموح للطلبات' in v_error) = 0 then
      raise;
    end if;
  end;

  alter table public.public_menu_tokens enable trigger trg_public_menu_token_cooldown;

  perform public.review_online_menu_order(v_order_id, 'accept', null);

  begin
    perform public.pay_order(v_order_id, 'cash');
    raise exception 'TEST_EXPECTED_CASHIER_DISPATCH_GATE';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_CASHIER_DISPATCH_GATE' then
      raise exception 'QR order could be paid before the cashier sent it to the barista';
    end if;
    if position('يجب إرسال طلب الأونلاين للباريستا أولاً' in v_error) = 0 then
      raise;
    end if;
  end;

  perform public.review_online_menu_order(v_order_id, 'send', null);
  update public.orders set barista_status = 'accepted' where id = v_order_id;
  if (select barista_preparation_status from public.orders where id = v_order_id) <> 'preparing' then
    raise exception 'Accepting a QR order did not move it to preparing';
  end if;

  begin
    perform public.pay_order(v_order_id, 'cash');
    raise exception 'TEST_EXPECTED_PREPARATION_GATE';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_PREPARATION_GATE' then
      raise exception 'Cashier payment was allowed before preparation finished';
    end if;
    if position('قبل انتهاء تحضير الباريستا' in v_error) = 0 then
      raise;
    end if;
  end;

  if public.set_barista_preparation_status(v_order_id, 'ready') <> 'ready' then
    raise exception 'Barista ready transition did not return ready';
  end if;

  if (select barista_preparation_status from public.orders where id = v_order_id) <> 'ready' then
    raise exception 'Barista ready transition was not persisted';
  end if;

  perform public.pay_order(v_order_id, 'cash');

  if not exists (
    select 1 from public.orders
    where id = v_order_id and status = 'completed' and payment_status = 'paid'
  ) then
    raise exception 'Cashier could not settle the order after barista marked it ready';
  end if;

  if has_table_privilege('anon', 'public.public_menu_tokens', 'select')
     or has_table_privilege('authenticated', 'public.public_menu_tokens', 'select') then
    raise exception 'Public menu token table is directly readable by API roles';
  end if;

  if has_function_privilege('anon', 'public.get_public_menu(uuid)', 'execute') = false
     or has_function_privilege('anon', 'public.submit_public_menu_order(uuid,jsonb,text)', 'execute') = false
     or has_function_privilege('anon', 'public.create_public_menu_token(uuid,uuid,text)', 'execute') then
    raise exception 'Public menu RPC permissions are incorrect';
  end if;
end
$qr_menu_test$;

do $platform_support_test$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_support uuid := '00000000-0000-0000-0000-000000000002';
  v_tenant uuid := gen_random_uuid();
  v_staff jsonb;
  v_tenants jsonb;
  v_overview jsonb;
  v_audit jsonb;
  v_session uuid;
  v_error text;
begin
  insert into auth.users (id, email)
  values (v_support, 'support@example.test');

  insert into public.tenants (id, name, phone, city, status)
  values (v_tenant, 'Support Fixture Cafe', '01000000000', 'Giza', 'active');

  perform set_config('request.jwt.claim.sub', v_admin::text, true);

  if public.platform_admin_set_platform_support_role('support@example.test', true) is not true then
    raise exception 'Platform admin could not grant support role';
  end if;

  if not exists (
    select 1 from public.user_roles
    where user_id = v_support and role = 'platform_support'
  ) then
    raise exception 'Support role was not persisted';
  end if;

  v_staff := public.platform_admin_list_platform_staff();
  if not exists (
    select 1
    from jsonb_array_elements(v_staff) staff
    where staff ->> 'email' = 'support@example.test'
      and staff ->> 'role' = 'platform_support'
  ) then
    raise exception 'Platform staff list omitted the support user';
  end if;

  perform set_config('request.jwt.claim.sub', v_support::text, true);

  v_tenants := public.platform_support_list_tenants(1, 50, 'Support Fixture Cafe', 'all');
  if jsonb_array_length(v_tenants -> 'items') <> 1
     or v_tenants -> 'items' -> 0 ->> 'name' <> 'Support Fixture Cafe'
     or (v_tenants -> 'items' -> 0) ? 'latest_subscription' then
    raise exception 'Support tenant directory returned wrong or excessive data';
  end if;

  v_overview := public.platform_support_overview_summary();
  if (v_overview ->> 'total')::bigint < 1
     or (v_overview ->> 'active')::bigint < 1 then
    raise exception 'Support overview summary is incomplete';
  end if;

  v_session := public.platform_admin_start_support_session(v_tenant, 'Support smoke test', 20);
  if not private.platform_admin_has_operational_support_session(v_tenant) then
    raise exception 'Support role could not activate its time-limited operational session';
  end if;

  v_audit := public.platform_support_list_audit_events(1, 50, 'Support Fixture Cafe');
  if jsonb_array_length(v_audit -> 'items') < 1 then
    raise exception 'Support audit feed omitted the newly created session';
  end if;

  begin
    perform public.platform_admin_set_platform_support_role('admin@example.test', true);
    raise exception 'TEST_EXPECTED_SUPPORT_ROLE_RESTRICTION';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_SUPPORT_ROLE_RESTRICTION' then
      raise exception 'Support staff could grant platform roles';
    end if;
    if position('غير مصرح' in v_error) = 0 then
      raise;
    end if;
  end;

  begin
    perform public.platform_admin_list_platform_staff();
    raise exception 'TEST_EXPECTED_TEAM_DIRECTORY_RESTRICTION';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_TEAM_DIRECTORY_RESTRICTION' then
      raise exception 'Support staff could read the privileged platform team directory';
    end if;
    if position('غير مصرح' in v_error) = 0 then
      raise;
    end if;
  end;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'platform_support_sessions'
      and policyname = 'platform_staff_read_own_support_sessions'
      and coalesce(qual, '') ilike '%platform_support%'
  ) then
    raise exception 'Support session read policy does not include the restricted support role';
  end if;

  perform public.platform_admin_end_support_session(v_session, 'Support smoke test complete');
  if private.platform_admin_has_operational_support_session(v_tenant) then
    raise exception 'Support session remained active after explicit end';
  end if;

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform public.platform_admin_set_platform_support_role('support@example.test', false);

  if exists (
    select 1 from public.user_roles
    where user_id = v_support and role = 'platform_support'
  ) then
    raise exception 'Support role was not revoked';
  end if;

  if has_function_privilege('anon', 'public.platform_admin_set_platform_support_role(text,boolean)', 'execute')
     or not has_function_privilege('authenticated', 'public.platform_admin_set_platform_support_role(text,boolean)', 'execute')
     or has_function_privilege('anon', 'public.platform_support_list_tenants(integer,integer,text,text)', 'execute') then
    raise exception 'Platform support role RPC permissions are incorrect';
  end if;
end
$platform_support_test$;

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

  if has_function_privilege('anon', 'public.record_order_print(uuid,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.record_order_print(uuid,text)', 'execute') then
    raise exception 'The order print audit RPC grants are incorrect';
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


do $readiness_indexes$
begin
  if to_regclass('public.idx_public_menu_tokens_branch_tenant') is null
     or to_regclass('public.idx_public_menu_tokens_created_by') is null then
    raise exception 'Public QR menu foreign-key indexes were not created';
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'platform_support_sessions'
      and policyname = 'platform_staff_read_own_support_sessions'
      and coalesce(qual, '') ilike '%auth.uid%'
  ) then
    raise exception 'Optimized platform support session read policy is missing';
  end if;
end
$readiness_indexes$;

select 'POS multi-ticket database migration tests passed' as result;


do $api_surface_hardening$
declare
  v_tenant uuid := gen_random_uuid();
  v_branch uuid := gen_random_uuid();
  v_token uuid := gen_random_uuid();
  v_error text;
begin
  -- Anonymous callers must not have direct access to tenant data or sequences.
  if has_table_privilege('anon', 'public.tenants', 'select')
     or has_table_privilege('anon', 'public.tenants', 'insert')
     or has_table_privilege('anon', 'public.orders', 'select')
     or has_table_privilege('anon', 'public.orders', 'insert')
     or has_sequence_privilege('anon', 'public.fixture_sensitive_sequence', 'usage') then
    raise exception 'Anonymous Data API table/view/sequence privileges remain exposed';
  end if;

  -- Preserve the public QR RPCs but remove the obsolete instant-sale bypass.
  if not has_function_privilege('anon', 'public.get_public_menu(uuid)', 'execute')
     or not has_function_privilege('anon', 'public.submit_public_menu_order(uuid,jsonb,text)', 'execute') then
    raise exception 'Public QR RPC access was unintentionally removed';
  end if;

  if has_function_privilege('anon', 'public.create_sale(uuid,uuid,jsonb,text,text,numeric,text)', 'execute')
     or has_function_privilege('authenticated', 'public.create_sale(uuid,uuid,jsonb,text,text,numeric,text)', 'execute') then
    raise exception 'Legacy instant-sale RPC remains executable by API roles';
  end if;

  if has_function_privilege('anon', 'public.sync_barista_preparation_status()', 'execute')
     or has_function_privilege('authenticated', 'public.sync_barista_preparation_status()', 'execute') then
    raise exception 'A trigger-only SECURITY DEFINER function is still executable as an RPC';
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_public_menu_token_cooldown'
      and not tgisinternal
  ) then
    raise exception 'Public QR per-token cooldown trigger is missing';
  end if;

  -- Exercise the cooldown guard against a real token row.
  insert into public.tenants (id, prices_include_vat, vat_percent)
  values (v_tenant, false, 0);
  insert into public.branches (id, tenant_id, is_active)
  values (v_branch, v_tenant, true);
  insert into public.public_menu_tokens (id, tenant_id, branch_id, token, table_label, last_order_at)
  values (gen_random_uuid(), v_tenant, v_branch, v_token, 'Cooldown fixture', now());

  begin
    update public.public_menu_tokens
    set last_order_at = now() + interval '1 second'
    where token = v_token;
    raise exception 'TEST_EXPECTED_QR_COOLDOWN';
  exception when others then
    get stacked diagnostics v_error = message_text;
    if v_error = 'TEST_EXPECTED_QR_COOLDOWN' then
      raise exception 'QR token cooldown did not reject a rapid repeat order';
    end if;
    if position('انتظر 10 ثوانٍ' in v_error) = 0 then
      raise;
    end if;
  end;

  delete from public.public_menu_tokens where token = v_token;
  delete from public.branches where id = v_branch;
  delete from public.tenants where id = v_tenant;
end
$api_surface_hardening$;


do $performance_lint_cleanup$
begin
  if to_regclass('public.tenants_admin_suspended_by_idx') is not null then
    raise exception 'Duplicate tenants.admin_suspended_by index still exists';
  end if;

  if not exists (
    select 1 from pg_class i
    join pg_index ix on ix.indexrelid = i.oid
    where i.oid = to_regclass('public.idx_fk_tenants_tenants_admin_suspended_by_fkey')
      and ix.indrelid = 'public.tenants'::regclass
  ) then
    raise exception 'The retained admin_suspended_by foreign-key index is missing';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'cafes'
      and policyname = 'Authenticated users can create cafes'
      and (position('select' in lower(coalesce(with_check, ''))) = 0
        or position('auth.uid' in lower(coalesce(with_check, ''))) = 0)
  ) then
    raise exception 'Cafe creation policy is missing the auth.uid initplan optimization';
  end if;
end
$performance_lint_cleanup$;

do $extended_public_api_grants$
begin
  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and (
        has_table_privilege('anon', c.oid, 'SELECT')
        or has_table_privilege('anon', c.oid, 'INSERT')
        or has_table_privilege('anon', c.oid, 'UPDATE')
        or has_table_privilege('anon', c.oid, 'DELETE')
        or has_table_privilege('anon', c.oid, 'TRUNCATE')
      )
  ) then
    raise exception 'anon still has direct table privileges in public';
  end if;

  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'S'
      and (
        has_sequence_privilege('anon', c.oid, 'USAGE')
        or has_sequence_privilege('anon', c.oid, 'SELECT')
        or has_sequence_privilege('anon', c.oid, 'UPDATE')
      )
  ) then
    raise exception 'anon still has direct sequence privileges in public';
  end if;

  if has_function_privilege('anon', 'public.base_unit_for(public.unit_dimension)', 'execute')
     or has_function_privilege('anon', 'public.role_default_modules(public.tenant_role)', 'execute')
     or has_function_privilege('anon', 'public.unit_dim(text)', 'execute') then
    raise exception 'Internal utility functions are still exposed to anon';
  end if;

  if has_function_privilege('anon', 'public.create_sale(uuid,uuid,jsonb,text,text,numeric,text)', 'execute')
     or has_function_privilege('authenticated', 'public.create_sale(uuid,uuid,jsonb,text,text,numeric,text)', 'execute') then
    raise exception 'Legacy create_sale RPC is still executable by API roles';
  end if;

  if not has_function_privilege('anon', 'public.get_public_menu(uuid)', 'execute')
     or not has_function_privilege('anon', 'public.submit_public_menu_order(uuid,jsonb,text)', 'execute') then
    raise exception 'The intended anonymous QR RPCs are not executable';
  end if;

  if exists (
    select 1
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    where d.defaclrole = (select oid from pg_roles where rolname = 'postgres')
      and d.defaclnamespace = 'public'::regnamespace
      and a.grantee in (
        0,
        (select oid from pg_roles where rolname = 'anon')
      )
  ) then
    raise exception 'postgres default privileges still expose future public objects';
  end if;
end
$extended_public_api_grants$;



do $rls_policy_consolidation_assertions$
declare
  v_count integer;
  v_qual text;
  v_check text;
begin
  -- The original member and platform-support predicates must remain ORed
  -- together after FOR ALL policy expansion.
  select count(*) into v_count
  from pg_policies
  where schemaname = 'public'
    and tablename = 'branches'
    and cmd = 'SELECT'
    and roles = array['authenticated']::name[];
  if v_count <> 1 then
    raise exception 'Branch SELECT policies were not consolidated into one policy';
  end if;

  select qual into v_qual
  from pg_policies
  where schemaname = 'public'
    and tablename = 'branches'
    and cmd = 'SELECT';
  if position('tenant_id' in coalesce(v_qual, '')) = 0
     or position('platform_admin_has_operational_support_session' in coalesce(v_qual, '')) = 0 then
    raise exception 'Branch SELECT consolidation lost a member or support predicate';
  end if;

  select with_check into v_check
  from pg_policies
  where schemaname = 'public'
    and tablename = 'branches'
    and cmd = 'INSERT';
  if position('tenant_id' in coalesce(v_check, '')) = 0
     or position('platform_admin_has_operational_support_session' in coalesce(v_check, '')) = 0 then
    raise exception 'Branch INSERT consolidation lost a member or support predicate';
  end if;

  select count(*) into v_count
  from pg_policies
  where schemaname = 'public'
    and tablename = 'branches'
    and cmd in ('SELECT','INSERT','UPDATE','DELETE');
  if v_count <> 4 then
    raise exception 'FOR ALL policy was not safely expanded to all four commands';
  end if;

  select count(*) into v_count
  from pg_policies
  where schemaname = 'storage'
    and tablename = 'objects'
    and cmd in ('SELECT','DELETE');
  if v_count <> 2 then
    raise exception 'Duplicate storage policies were not consolidated';
  end if;

  if exists (
    select 1
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public','storage')
      and p.polpermissive
      and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]
      and p.polcmd in ('*','r','a','w','d')
    group by p.polrelid, p.polcmd
    having count(*) > 1
  ) then
    raise exception 'Duplicate authenticated permissive policies remain in the fixture';
  end if;
end
$rls_policy_consolidation_assertions$;
