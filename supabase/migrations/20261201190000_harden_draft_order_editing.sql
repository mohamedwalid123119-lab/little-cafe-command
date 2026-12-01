-- Harden draft-order editing before exposing it in the POS.
-- The original implementation is retained as an internal function; this wrapper
-- adds soft-delete and open-shift guards before invoking its server-side repricing logic.

ALTER FUNCTION public.update_draft_order(uuid, jsonb, text, text, numeric, text)
  RENAME TO update_draft_order_internal;

REVOKE ALL ON FUNCTION public.update_draft_order_internal(uuid, jsonb, text, text, numeric, text)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.update_draft_order(
  _order uuid,
  _items jsonb,
  _order_type text DEFAULT NULL,
  _table_label text DEFAULT NULL,
  _discount numeric DEFAULT NULL,
  _notes text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_support boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول أولاً';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = _order
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الطلب غير موجود';
  END IF;

  IF v_order.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'لا يمكن تعديل طلب موجود في المحذوفات';
  END IF;

  v_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);

  IF NOT v_support AND (
    NOT public.can_write(v_order.tenant_id, 'pos')
    OR NOT EXISTS (
      SELECT 1
      FROM public.memberships m
      WHERE m.tenant_id = v_order.tenant_id
        AND m.user_id = v_uid
        AND m.is_active
        AND m.role::text IN ('owner', 'manager', 'cashier')
        AND (
          m.role::text = 'owner'
          OR m.branch_id IS NULL
          OR m.branch_id = v_order.branch_id
        )
    )
  ) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تعديل هذا الطلب';
  END IF;

  IF v_order.status <> 'pending'
     OR v_order.payment_status IS DISTINCT FROM 'unpaid'
     OR v_order.barista_status NOT IN ('not_sent', 'rejected') THEN
    RAISE EXCEPTION 'لا يمكن تعديل الطلب بعد إرساله أو قبوله أو دفعه';
  END IF;

  IF v_order.cash_session_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.cash_sessions cs
    WHERE cs.id = v_order.cash_session_id
      AND cs.tenant_id = v_order.tenant_id
      AND cs.branch_id = v_order.branch_id
      AND cs.status = 'open'
  ) THEN
    RAISE EXCEPTION 'وردية الطلب مغلقة؛ لا يمكن تعديله';
  END IF;

  PERFORM public.update_draft_order_internal(
    _order, _items, _order_type, _table_label, _discount, _notes
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.update_draft_order(uuid, jsonb, text, text, numeric, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_draft_order(uuid, jsonb, text, text, numeric, text)
  TO authenticated;
