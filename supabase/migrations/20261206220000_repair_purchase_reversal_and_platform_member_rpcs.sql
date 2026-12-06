-- Repair two release-blocking regressions found by the production retest.
-- 1) Expense reversals are signed ledger entries: original expenses are positive,
--    linked reversals are negative. The legacy expenses_amount_check1 only allowed
--    positive values and blocked purchase cancellation.
ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_amount_check1;

ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_amount_sign_check;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_amount_sign_check
  CHECK (
    (reversal_of IS NULL AND amount > 0)
    OR (reversal_of IS NOT NULL AND amount < 0)
  );

-- 2) Keep the public RPCs self-contained. The earlier public wrappers delegated
--    into the private schema; that dependency caused the platform member editor
--    to fail in the hardened production permission environment.
CREATE OR REPLACE FUNCTION public.platform_admin_list_tenant_members(_tenant_id uuid)
RETURNS TABLE (
  membership_id uuid,
  user_id uuid,
  email text,
  display_name text,
  phone text,
  role public.tenant_role,
  branch_id uuid,
  branch_name text,
  modules text[],
  is_active boolean,
  created_at timestamptz,
  last_sign_in_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL
     OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح: إدارة مستخدمي الكافيهات لمالك المنصة فقط'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = _tenant_id) THEN
    RAISE EXCEPTION 'الكافيه غير موجود';
  END IF;

  RETURN QUERY
  SELECT
    m.id,
    m.user_id,
    CASE WHEN u.raw_user_meta_data ? 'phone_login' THEN NULL ELSE u.email::text END,
    COALESCE(
      NULLIF(u.raw_user_meta_data ->> 'full_name', ''),
      NULLIF(u.raw_user_meta_data ->> 'name', ''),
      NULLIF(u.raw_user_meta_data ->> 'display_name', '')
    ),
    COALESCE(
      NULLIF(u.raw_user_meta_data ->> 'phone_login', ''),
      NULLIF(u.phone, '')
    ),
    m.role,
    m.branch_id,
    b.name,
    m.modules,
    m.is_active,
    m.created_at,
    u.last_sign_in_at
  FROM public.memberships m
  JOIN auth.users u ON u.id = m.user_id
  LEFT JOIN public.branches b
    ON b.id = m.branch_id
   AND b.tenant_id = m.tenant_id
  WHERE m.tenant_id = _tenant_id
  ORDER BY
    CASE m.role
      WHEN 'owner'::public.tenant_role THEN 1
      WHEN 'manager'::public.tenant_role THEN 2
      WHEN 'inventory_manager'::public.tenant_role THEN 3
      WHEN 'cashier'::public.tenant_role THEN 4
      ELSE 5
    END,
    m.created_at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_update_tenant_member(
  _membership_id uuid,
  _role public.tenant_role,
  _branch_id uuid,
  _modules text[],
  _is_active boolean,
  _reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_membership public.memberships%ROWTYPE;
  v_before jsonb;
  v_after jsonb;
  v_allowed_modules constant text[] := ARRAY[
    'dashboard', 'pos', 'products', 'recipes', 'cost', 'inventory',
    'purchasing', 'suppliers', 'expenses', 'reports', 'employees',
    'settings', 'multi_branch', 'qr_menu', 'advanced_analytics'
  ];
BEGIN
  IF v_actor IS NULL
     OR NOT public.has_role(v_actor, 'platform_admin'::public.app_role) THEN
    RAISE EXCEPTION 'غير مصرح: تعديل مستخدمي الكافيهات لمالك المنصة فقط'
      USING ERRCODE = '42501';
  END IF;

  IF _role IS NULL OR _is_active IS NULL THEN
    RAISE EXCEPTION 'الدور وحالة العضوية مطلوبان';
  END IF;

  IF NULLIF(BTRIM(_reason), '') IS NULL
     OR CHAR_LENGTH(BTRIM(_reason)) NOT BETWEEN 5 AND 1000 THEN
    RAISE EXCEPTION 'سبب التعديل يجب أن يكون من 5 إلى 1000 حرف';
  END IF;

  SELECT *
  INTO v_membership
  FROM public.memberships
  WHERE id = _membership_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'عضوية المستخدم غير موجودة';
  END IF;

  PERFORM 1
  FROM public.tenants
  WHERE id = v_membership.tenant_id
  FOR UPDATE;

  IF _branch_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.branches b
       WHERE b.id = _branch_id
         AND b.tenant_id = v_membership.tenant_id
     ) THEN
    RAISE EXCEPTION 'الفرع المحدد لا يتبع هذا الكافيه';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM UNNEST(COALESCE(_modules, public.role_default_modules(_role))) AS requested(module_name)
    WHERE requested.module_name IS NULL
       OR NOT (requested.module_name = ANY(v_allowed_modules))
  ) THEN
    RAISE EXCEPTION 'تحتوي الصلاحيات على وحدة غير معروفة';
  END IF;

  IF v_membership.role = 'owner'::public.tenant_role
     AND v_membership.is_active
     AND (_role <> 'owner'::public.tenant_role OR NOT _is_active)
     AND (
       SELECT COUNT(*)
       FROM public.memberships m
       WHERE m.tenant_id = v_membership.tenant_id
         AND m.role = 'owner'::public.tenant_role
         AND m.is_active
     ) <= 1 THEN
    RAISE EXCEPTION 'لا يمكن تعطيل أو تخفيض صلاحية آخر مالك نشط للكافيه';
  END IF;

  v_before := jsonb_build_object(
    'user_id', v_membership.user_id,
    'role', v_membership.role,
    'branch_id', v_membership.branch_id,
    'modules', v_membership.modules,
    'is_active', v_membership.is_active
  );

  UPDATE public.memberships
  SET role = _role,
      branch_id = _branch_id,
      modules = COALESCE(_modules, public.role_default_modules(_role)),
      is_active = _is_active,
      updated_at = now()
  WHERE id = _membership_id
  RETURNING jsonb_build_object(
    'user_id', user_id,
    'role', role,
    'branch_id', branch_id,
    'modules', modules,
    'is_active', is_active
  )
  INTO v_after;

  INSERT INTO public.audit_logs (
    tenant_id, actor_id, action, entity_type, entity_id, summary, details
  )
  VALUES (
    v_membership.tenant_id,
    v_actor,
    'platform_admin.membership_updated',
    'membership',
    _membership_id,
    'تعديل عضوية مستخدم بواسطة إدارة المنصة',
    jsonb_build_object(
      'reason', BTRIM(_reason),
      'before', v_before,
      'after', v_after
    )
  );

  RETURN _membership_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.platform_admin_list_tenant_members(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_list_tenant_members(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_update_tenant_member(
  uuid, public.tenant_role, uuid, text[], boolean, text
) TO authenticated;
