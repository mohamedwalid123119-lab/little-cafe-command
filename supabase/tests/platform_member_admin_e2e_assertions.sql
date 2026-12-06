-- End-to-end regression coverage for purchase reversals and platform member RPCs.
INSERT INTO public.tenants(id,name)
VALUES ('10000000-0000-0000-0000-000000000001','Fixture Cafe');
INSERT INTO public.branches(id,tenant_id,name)
VALUES ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Main');
INSERT INTO auth.users(id,email,raw_user_meta_data)
VALUES
  ('30000000-0000-0000-0000-000000000001','platform@example.test','{}'::jsonb),
  ('30000000-0000-0000-0000-000000000002','cashier@example.test','{"full_name":"Test Cashier"}'::jsonb);
INSERT INTO public.user_roles(user_id,role)
VALUES ('30000000-0000-0000-0000-000000000001','platform_admin');
INSERT INTO public.memberships(id,tenant_id,user_id,role,branch_id,modules,is_active)
VALUES (
  '40000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000002',
  'cashier',
  '20000000-0000-0000-0000-000000000001',
  ARRAY['dashboard','pos'],
  true
);

DO $member_rpc_e2e$
DECLARE
  v_count integer;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','30000000-0000-0000-0000-000000000001',true);

  SELECT count(*) INTO v_count
  FROM public.platform_admin_list_tenant_members('10000000-0000-0000-0000-000000000001');
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Platform admin member list RPC did not return the cafe member';
  END IF;

  PERFORM public.platform_admin_update_tenant_member(
    '40000000-0000-0000-0000-000000000001',
    'manager',
    '20000000-0000-0000-0000-000000000001',
    ARRAY['dashboard','pos','inventory'],
    true,
    'Acceptance test permission update'
  );

  IF NOT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE id='40000000-0000-0000-0000-000000000001'
      AND role='manager'
      AND modules=ARRAY['dashboard','pos','inventory']::text[]
      AND is_active
  ) THEN
    RAISE EXCEPTION 'Platform admin member update RPC did not persist role and module changes';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE action='platform_admin.membership_updated'
      AND entity_id='40000000-0000-0000-0000-000000000001'
      AND details->>'reason'='Acceptance test permission update'
  ) THEN
    RAISE EXCEPTION 'Platform admin member update did not write its audit record';
  END IF;

  PERFORM set_config('request.jwt.claim.sub','30000000-0000-0000-0000-000000000002',true);
  BEGIN
    PERFORM public.platform_admin_list_tenant_members('10000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'Non-platform user unexpectedly listed tenant members';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$member_rpc_e2e$;

-- Signed expense ledger: normal expenses remain positive and linked reversals
-- are negative, so cancellation offsets the original without violating checks.
INSERT INTO public.expenses(id,tenant_id,purchase_id,amount)
VALUES ('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001',550);
INSERT INTO public.expenses(id,tenant_id,reversal_of,amount)
VALUES ('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',-550);

DO $expense_sign$
BEGIN
  IF (SELECT sum(amount) FROM public.expenses WHERE tenant_id='10000000-0000-0000-0000-000000000001') <> 0 THEN
    RAISE EXCEPTION 'Signed purchase expense reversal did not net to zero';
  END IF;

  INSERT INTO public.expenses(id,tenant_id,category,amount)
  VALUES ('50000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001','مرتجع مشتريات',-8);
  BEGIN
    INSERT INTO public.expenses(id,tenant_id,reversal_of,amount)
    VALUES ('50000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',550);
    RAISE EXCEPTION 'Positive reversal amount unexpectedly passed the signed ledger constraint';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END
$expense_sign$;

SELECT 'purchase reversal and platform member RPC assertions passed' AS result;
