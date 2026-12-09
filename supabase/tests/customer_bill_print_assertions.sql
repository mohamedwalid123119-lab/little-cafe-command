-- Customer bill printing permissions and payment-state assertions.
-- The shared fixture stubs operational-support access as true; disable that bypass
-- in this isolated test database so membership-role authorization is exercised.
create or replace function public.platform_admin_has_operational_support_session(_tenant uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$ select false $function$;

do $test$
declare
  v_tenant uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid(); v_captain uuid := gen_random_uuid();
  v_unpaid uuid := gen_random_uuid(); v_paid_sent uuid := gen_random_uuid(); v_cancelled uuid := gen_random_uuid();
  v_count integer; v_error text; v_kind text;
begin
  insert into auth.users(id,email) values(v_cashier,'cashier-bill@example.test'),(v_captain,'captain-bill@example.test');
  insert into public.tenants(id) values(v_tenant);
  insert into public.branches(id,tenant_id) values(v_branch,v_tenant);
  insert into public.memberships(tenant_id,user_id,role,branch_id,is_active) values
    (v_tenant,v_cashier,'cashier',v_branch,true),(v_tenant,v_captain,'captain',v_branch,true);
  insert into public.orders(id,tenant_id,branch_id,order_type,status,payment_status,total,order_number) values
    (v_unpaid,v_tenant,v_branch,'dine_in','pending','unpaid',50,9701),
    (v_paid_sent,v_tenant,v_branch,'dine_in','pending','paid',50,9703),
    (v_cancelled,v_tenant,v_branch,'dine_in','cancelled','unpaid',50,9702);
  update public.orders set barista_status='sent' where id=v_paid_sent;
  perform set_config('request.jwt.claim.sub',v_cashier::text,true);
  v_count:=public.record_order_print(v_unpaid,'customer_bill');
  if v_count<>1 then raise exception 'Expected customer_bill count 1, got %',v_count; end if;
  v_count:=public.record_order_print(v_paid_sent,'receipt');
  if v_count<>1 then raise exception 'Expected paid pending receipt count 1, got %',v_count; end if;
  v_count:=public.record_order_print(v_paid_sent,'barista_ticket');
  if v_count<>1 then raise exception 'Expected paid sent barista_ticket count 1, got %',v_count; end if;
  begin
    perform public.record_order_print(v_unpaid,'receipt');
    raise exception 'TEST_EXPECTED_UNPAID_RECEIPT_REJECTION';
  exception when others then get stacked diagnostics v_error=message_text;
    if v_error='TEST_EXPECTED_UNPAID_RECEIPT_REJECTION' or position('لا يمكن طباعة فاتورة تحصيل' in v_error)=0 then raise; end if;
  end;
  begin
    perform public.record_order_print(v_cancelled,'customer_bill');
    raise exception 'TEST_EXPECTED_CANCELLED_BILL_REJECTION';
  exception when others then get stacked diagnostics v_error=message_text;
    if v_error='TEST_EXPECTED_CANCELLED_BILL_REJECTION' or position('ملغي أو مرتجع' in v_error)=0 then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub',v_captain::text,true);
  foreach v_kind in array array['customer_bill','receipt','barista_ticket'] loop
    begin
      perform public.record_order_print(v_unpaid,v_kind);
      raise exception 'TEST_EXPECTED_CAPTAIN_REJECTION';
    exception when others then
      if sqlerrm='TEST_EXPECTED_CAPTAIN_REJECTION' or position('ليس لديك صلاحية' in sqlerrm)=0 then raise; end if;
    end;
  end loop;
end
$test$;
