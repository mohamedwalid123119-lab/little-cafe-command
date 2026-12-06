-- Keep expense amounts sign-safe while supporting the two legitimate negative ledger entries:
-- 1) purchase cancellation reversals linked to their original expense
-- 2) approved supplier returns linked to their supplier_returns record.
ALTER TABLE public.supplier_returns
  ADD CONSTRAINT supplier_returns_id_tenant_unique UNIQUE (id, tenant_id);

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS supplier_return_id uuid;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_supplier_return_tenant_fkey
    FOREIGN KEY (supplier_return_id, tenant_id)
    REFERENCES public.supplier_returns(id, tenant_id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS expenses_one_supplier_return_idx
  ON public.expenses(supplier_return_id)
  WHERE supplier_return_id IS NOT NULL;

ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_amount_check1;

ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_amount_sign_check;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_amount_sign_check
  CHECK (
    (
      amount > 0
      AND reversal_of IS NULL
      AND supplier_return_id IS NULL
    )
    OR
    (
      amount < 0
      AND (
        (reversal_of IS NOT NULL AND supplier_return_id IS NULL)
        OR
        (reversal_of IS NULL AND supplier_return_id IS NOT NULL)
      )
    )
  );

CREATE OR REPLACE FUNCTION public.review_supplier_return(
  _return uuid,
  _approve boolean,
  _review_notes text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_return public.supplier_returns%ROWTYPE;
  v_role text;
  v_return_total numeric(14,2);
  v_replacement_total numeric(14,2);
  v_item record;
  v_available numeric(14,3);
BEGIN
  SELECT * INTO v_return
  FROM public.supplier_returns
  WHERE id = _return
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'عملية المرتجع غير موجودة'; END IF;

  SELECT m.role INTO v_role
  FROM public.memberships m
  WHERE m.tenant_id = v_return.tenant_id
    AND m.user_id = auth.uid()
    AND m.is_active
    AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_return.branch_id)
  LIMIT 1;

  IF v_role IS NULL OR v_role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'اعتماد مرتجعات المورد متاح للمالك أو المدير فقط';
  END IF;
  IF v_return.status <> 'draft' THEN
    RAISE EXCEPTION 'تمت مراجعة العملية بالفعل';
  END IF;
  IF v_return.purchase_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.purchases p
    WHERE p.id = v_return.purchase_id
      AND p.tenant_id = v_return.tenant_id
      AND p.supplier_id = v_return.supplier_id
      AND p.status = 'received'
  ) THEN
    RAISE EXCEPTION 'الفاتورة الأصلية لا تخص هذا المورد أو ليست محفوظة';
  END IF;

  IF NOT _approve THEN
    UPDATE public.supplier_returns
    SET status = 'rejected', reviewed_by = auth.uid(),
        reviewed_at = now(), review_notes = NULLIF(btrim(_review_notes), '')
    WHERE id = _return;
    RETURN;
  END IF;

  SELECT
    COALESCE(sum(line_total) FILTER (WHERE item_type = 'returned'), 0),
    COALESCE(sum(line_total) FILTER (WHERE item_type = 'replacement'), 0)
  INTO v_return_total, v_replacement_total
  FROM public.supplier_return_items
  WHERE return_id = _return AND tenant_id = v_return.tenant_id;

  IF v_return_total <= 0 THEN RAISE EXCEPTION 'أضف صنفًا مرتجعًا واحدًا على الأقل'; END IF;
  IF v_return.operation_type = 'exchange' AND v_replacement_total <= 0 THEN
    RAISE EXCEPTION 'أضف الصنف البديل للاستبدال';
  END IF;
  IF v_return.operation_type = 'return' AND v_replacement_total > 0 THEN
    RAISE EXCEPTION 'لا يمكن إضافة أصناف بديلة إلى عملية مرتجع نقدي';
  END IF;

  FOR v_item IN
    SELECT ingredient_id, quantity, unit_cost
    FROM public.supplier_return_items
    WHERE return_id = _return
      AND tenant_id = v_return.tenant_id
      AND item_type = 'returned'
  LOOP
    IF v_return.purchase_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.purchase_items pi
      WHERE pi.purchase_id = v_return.purchase_id
        AND pi.tenant_id = v_return.tenant_id
        AND pi.ingredient_id = v_item.ingredient_id
        AND pi.quantity >= v_item.quantity
    ) THEN
      RAISE EXCEPTION 'كمية المرتجع تتجاوز الكمية المسجلة في الفاتورة الأصلية';
    END IF;

    SELECT COALESCE(s.quantity, 0) INTO v_available
    FROM public.v_ingredient_stock s
    WHERE s.tenant_id = v_return.tenant_id
      AND s.branch_id = v_return.branch_id
      AND s.ingredient_id = v_item.ingredient_id;

    IF COALESCE(v_available, 0) < v_item.quantity THEN
      RAISE EXCEPTION 'الرصيد لا يكفي لإرجاع الصنف % للمورد', v_item.ingredient_id;
    END IF;

    INSERT INTO public.inventory_movements (
      tenant_id, branch_id, ingredient_id, movement_type,
      quantity, unit_cost, reference_id, notes, created_by
    )
    VALUES (
      v_return.tenant_id, v_return.branch_id, v_item.ingredient_id, 'supplier_return',
      -v_item.quantity, v_item.unit_cost, v_return.id,
      'مرتجع مورد: ' || v_return.reason, auth.uid()
    );
  END LOOP;

  FOR v_item IN
    SELECT ingredient_id, quantity, unit_cost
    FROM public.supplier_return_items
    WHERE return_id = _return
      AND tenant_id = v_return.tenant_id
      AND item_type = 'replacement'
  LOOP
    INSERT INTO public.inventory_movements (
      tenant_id, branch_id, ingredient_id, movement_type,
      quantity, unit_cost, reference_id, notes, created_by
    )
    VALUES (
      v_return.tenant_id, v_return.branch_id, v_item.ingredient_id, 'supplier_exchange',
      v_item.quantity, v_item.unit_cost, v_return.id,
      'صنف بديل من المورد: ' || v_return.reason, auth.uid()
    );
  END LOOP;

  IF v_return_total > 0 THEN
    INSERT INTO public.expenses (
      tenant_id, branch_id, category, description, amount,
      spent_at, created_by, supplier_return_id
    )
    VALUES (
      v_return.tenant_id, v_return.branch_id, 'مرتجع مشتريات',
      'مرتجع للمورد: ' || v_return.reason, -v_return_total,
      (now() AT TIME ZONE 'Africa/Cairo')::date, auth.uid(), v_return.id
    );
  END IF;

  IF v_replacement_total > 0 THEN
    INSERT INTO public.expenses (
      tenant_id, branch_id, category, description, amount, spent_at, created_by
    )
    VALUES (
      v_return.tenant_id, v_return.branch_id, 'استبدال مشتريات',
      'أصناف بديلة من المورد: ' || v_return.reason, v_replacement_total,
      (now() AT TIME ZONE 'Africa/Cairo')::date, auth.uid()
    );
  END IF;

  UPDATE public.supplier_returns
  SET status = 'approved',
      total_return_amount = v_return_total,
      total_replacement_amount = v_replacement_total,
      supplier_credit_amount = greatest(v_return_total - v_replacement_total, 0),
      amount_due_to_supplier = greatest(v_replacement_total - v_return_total, 0),
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_notes = NULLIF(btrim(_review_notes), '')
  WHERE id = _return;
END;
$function$;
