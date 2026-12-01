-- Safe soft-delete and recovery workflow for POS orders.
-- Paid orders are voided through the existing FIFO-aware void_order RPC first.
-- Restoring a paid order restores its historical record as CANCELLED; it does
-- not recreate a sale or charge the customer again.

CREATE OR REPLACE FUNCTION public.soft_delete_order(
  _order uuid,
  _reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_is_support boolean;
  v_is_manager boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول أولاً';
  END IF;

  IF _reason IS NULL OR char_length(btrim(_reason)) < 3 OR char_length(_reason) > 500 THEN
    RAISE EXCEPTION 'اكتب سبب الحذف من 3 إلى 500 حرف';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = _order
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الطلب غير موجود';
  END IF;

  IF v_order.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'الطلب موجود بالفعل في المحذوفات';
  END IF;

  v_is_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);

  IF v_order.status = 'completed' AND v_order.payment_status = 'paid' THEN
    v_is_manager := v_is_support OR EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = v_order.tenant_id
        AND m.user_id = v_uid
        AND m.is_active
        AND m.role::text IN ('owner','manager')
        AND (m.role::text = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_order.branch_id)
    );

    IF NOT v_is_manager THEN
      RAISE EXCEPTION 'حذف الفاتورة المدفوعة متاح للمالك أو المدير فقط';
    END IF;

    -- Existing routine validates FIFO allocations, restores stock and blocks
    -- voiding against a closed shift. It also marks the order cancelled.
    PERFORM public.void_order(_order, _reason);
  ELSE
    IF v_order.status NOT IN ('draft','pending')
       OR v_order.payment_status IS DISTINCT FROM 'unpaid' THEN
      RAISE EXCEPTION 'لا يمكن حذف هذا الطلب بهذه الحالة';
    END IF;

    IF NOT v_is_support AND (
      NOT public.can_write(v_order.tenant_id, 'pos')
      OR NOT EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.tenant_id = v_order.tenant_id
          AND m.user_id = v_uid
          AND m.is_active
          AND m.role::text IN ('owner','manager','cashier')
          AND (m.role::text = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_order.branch_id)
      )
    ) THEN
      RAISE EXCEPTION 'ليس لديك صلاحية حذف هذا الطلب';
    END IF;

    IF v_order.barista_status = 'accepted' THEN
      RAISE EXCEPTION 'لا يمكن حذف طلب قبله الباريستا';
    END IF;

    IF v_order.cash_session_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.cash_sessions cs
      WHERE cs.id = v_order.cash_session_id AND cs.status = 'closed'
    ) THEN
      RAISE EXCEPTION 'لا يمكن حذف طلب تابع لوردية مغلقة';
    END IF;
  END IF;

  UPDATE public.orders
  SET deleted_at = now(),
      deleted_by = v_uid,
      notes = left(concat_ws(' | ', notes, 'سبب الحذف: ' || btrim(_reason)), 500),
      updated_at = now()
  WHERE id = _order AND tenant_id = v_order.tenant_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.restore_deleted_order(
  _order uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_is_support boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول أولاً';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = _order
  FOR UPDATE;

  IF NOT FOUND OR v_order.deleted_at IS NULL THEN
    RAISE EXCEPTION 'الطلب غير موجود في المحذوفات';
  END IF;

  v_is_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);

  IF v_order.status = 'cancelled' AND v_order.payment_status = 'paid' THEN
    IF NOT v_is_support AND NOT EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = v_order.tenant_id
        AND m.user_id = v_uid
        AND m.is_active
        AND m.role::text IN ('owner','manager')
        AND (m.role::text = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_order.branch_id)
    ) THEN
      RAISE EXCEPTION 'استعادة سجل فاتورة مدفوعة متاحة للمالك أو المدير فقط';
    END IF;
    -- This is record recovery only. The original sale remains voided and
    -- inventory remains restored; no duplicate sale or stock consumption.
  ELSIF v_order.status IN ('draft','pending')
        AND v_order.payment_status IS DISTINCT FROM 'paid' THEN
    IF NOT v_is_support AND (
      NOT public.can_write(v_order.tenant_id, 'pos')
      OR NOT EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.tenant_id = v_order.tenant_id
          AND m.user_id = v_uid
          AND m.is_active
          AND m.role::text IN ('owner','manager','cashier')
          AND (m.role::text = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_order.branch_id)
      )
    ) THEN
      RAISE EXCEPTION 'ليس لديك صلاحية استعادة هذا الطلب';
    END IF;

    IF v_order.cash_session_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.cash_sessions cs
      WHERE cs.id = v_order.cash_session_id AND cs.status = 'closed'
    ) THEN
      RAISE EXCEPTION 'لا يمكن استعادة طلب تابع لوردية مغلقة';
    END IF;
  ELSE
    RAISE EXCEPTION 'حالة الطلب لا تسمح بالاستعادة';
  END IF;

  UPDATE public.orders
  SET deleted_at = NULL,
      deleted_by = NULL,
      updated_at = now()
  WHERE id = _order AND tenant_id = v_order.tenant_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.soft_delete_order(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_order(uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.restore_deleted_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_deleted_order(uuid) TO authenticated;
