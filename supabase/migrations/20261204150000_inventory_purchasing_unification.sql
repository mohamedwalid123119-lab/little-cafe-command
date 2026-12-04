-- CAFE OS: unified inventory purchasing, invoice expenses, payments, and attachments.
-- This migration preserves all existing purchases and stock ledger rows.

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS invoice_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Africa/Cairo')::date,
  ADD COLUMN IF NOT EXISTS subtotal_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal_amount >= 0),
  ADD COLUMN IF NOT EXISTS discount_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  ADD COLUMN IF NOT EXISTS tax_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  ADD COLUMN IF NOT EXISTS paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  ADD COLUMN IF NOT EXISTS supplier_credit_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (supplier_credit_amount >= 0),
  ADD COLUMN IF NOT EXISTS cancellation_reason text;

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS purchase_id uuid,
  ADD COLUMN IF NOT EXISTS reversal_of uuid;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_id_tenant_unique UNIQUE (id, tenant_id),
  ADD CONSTRAINT expenses_purchase_tenant_fkey
    FOREIGN KEY (purchase_id, tenant_id)
    REFERENCES public.purchases(id, tenant_id) ON DELETE RESTRICT,
  ADD CONSTRAINT expenses_reversal_tenant_fkey
    FOREIGN KEY (reversal_of, tenant_id)
    REFERENCES public.expenses(id, tenant_id) ON DELETE RESTRICT,
  ADD CONSTRAINT expenses_reversal_not_self CHECK (reversal_of IS NULL OR reversal_of <> id);

CREATE UNIQUE INDEX IF NOT EXISTS expenses_one_purchase_invoice_idx
  ON public.expenses(purchase_id) WHERE purchase_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS expenses_one_reversal_idx
  ON public.expenses(reversal_of) WHERE reversal_of IS NOT NULL;

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_amount_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_amount_nonzero_check CHECK (amount <> 0);

-- A purchase payment is an immutable payment event. Its source is explicit,
-- so owner funds, cafe treasury, bank/wallet, and the active cash shift remain distinct.
CREATE TABLE public.purchase_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  purchase_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  source_type text NOT NULL CHECK (
    source_type IN ('cash_session','cafe_treasury','bank_account','wallet','owner_personal','other')
  ),
  payment_method text NOT NULL DEFAULT 'cash' CHECK (
    payment_method IN ('cash','card','wallet','bank_transfer','other')
  ),
  cash_session_id uuid,
  reference_number text,
  notes text CHECK (notes IS NULL OR char_length(notes) <= 500),
  paid_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (purchase_id, tenant_id)
    REFERENCES public.purchases(id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, tenant_id)
    REFERENCES public.branches(id, tenant_id),
  FOREIGN KEY (cash_session_id, branch_id, tenant_id)
    REFERENCES public.cash_sessions(id, branch_id, tenant_id),
  CHECK (
    (source_type = 'cash_session' AND cash_session_id IS NOT NULL)
    OR (source_type <> 'cash_session' AND cash_session_id IS NULL)
  )
);

CREATE INDEX purchase_payments_purchase_date_idx
  ON public.purchase_payments(purchase_id, paid_at DESC);

ALTER TABLE public.purchase_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchase_payments FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.purchase_payments TO authenticated;
GRANT ALL ON public.purchase_payments TO service_role;

CREATE POLICY purchase_payments_read_inventory
  ON public.purchase_payments FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
CREATE POLICY purchase_payments_insert_owner_manager
  ON public.purchase_payments FOR INSERT TO authenticated
  WITH CHECK (
    public.can_write(tenant_id, 'inventory')
    AND created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = purchase_payments.tenant_id
        AND m.user_id = auth.uid()
        AND m.is_active
        AND m.role IN ('owner','manager')
        AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = purchase_payments.branch_id)
    )
  );

-- Multiple images/documents may be attached to a single invoice.
CREATE TABLE public.purchase_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  purchase_id uuid NOT NULL,
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp','application/pdf')),
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 15728640),
  uploaded_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (purchase_id, tenant_id)
    REFERENCES public.purchases(id, tenant_id) ON DELETE RESTRICT
);

CREATE INDEX purchase_attachments_invoice_idx
  ON public.purchase_attachments(purchase_id, created_at);

ALTER TABLE public.purchase_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchase_attachments FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.purchase_attachments TO authenticated;
GRANT ALL ON public.purchase_attachments TO service_role;

CREATE POLICY purchase_attachments_read_inventory
  ON public.purchase_attachments FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
CREATE POLICY purchase_attachments_insert_inventory
  ON public.purchase_attachments FOR INSERT TO authenticated
  WITH CHECK (
    public.can_write(tenant_id, 'inventory')
    AND uploaded_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.purchases p
      WHERE p.id = purchase_attachments.purchase_id
        AND p.tenant_id = purchase_attachments.tenant_id
        AND p.status IN ('draft','received')
    )
  );

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'purchase-invoices',
  'purchase-invoices',
  false,
  15728640,
  ARRAY['image/jpeg','image/png','image/webp','application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 15728640,
    allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','application/pdf'];

CREATE POLICY purchase_invoice_objects_read
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'purchase-invoices'
    AND public.has_module(((storage.foldername(name))[1])::uuid, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.purchase_attachments a
      WHERE a.storage_path = storage.objects.name
        AND a.tenant_id = ((storage.foldername(name))[1])::uuid
    )
  );

CREATE POLICY purchase_invoice_objects_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'purchase-invoices'
    AND public.can_write(((storage.foldername(name))[1])::uuid, 'inventory')
    AND (storage.foldername(name))[2] IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.purchases p
      WHERE p.id = ((storage.foldername(name))[2])::uuid
        AND p.tenant_id = ((storage.foldername(name))[1])::uuid
        AND p.status IN ('draft','received')
    )
  );

-- Remove the obsolete Purchasing module from role defaults. Purchase
-- invoices are now part of Inventory for every cafe role.
CREATE OR REPLACE FUNCTION public.role_default_modules(_role public.tenant_role)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $role_defaults$
  SELECT CASE _role
    WHEN 'owner' THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','suppliers','expenses','reports','employees','settings']
    WHEN 'manager' THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','suppliers','expenses','reports']
    WHEN 'cashier' THEN ARRAY['pos']
    WHEN 'barista' THEN ARRAY['pos']
    WHEN 'captain' THEN ARRAY['pos']
    WHEN 'inventory_manager' THEN ARRAY['dashboard','inventory','suppliers']
  END
$role_defaults$;

-- All purchase records are now governed by the Inventory module, not a
-- separate Purchasing module.
DROP POLICY IF EXISTS "purchases read" ON public.purchases;
DROP POLICY IF EXISTS "purchases insert" ON public.purchases;
DROP POLICY IF EXISTS "purchases update" ON public.purchases;
DROP POLICY IF EXISTS "purchases delete drafts" ON public.purchases;
CREATE POLICY purchases_read_inventory
  ON public.purchases FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
CREATE POLICY purchases_insert_inventory
  ON public.purchases FOR INSERT TO authenticated
  WITH CHECK (public.can_write(tenant_id, 'inventory'));
CREATE POLICY purchases_update_inventory
  ON public.purchases FOR UPDATE TO authenticated
  USING (public.can_write(tenant_id, 'inventory'))
  WITH CHECK (public.can_write(tenant_id, 'inventory'));
REVOKE DELETE ON public.purchases FROM authenticated;

DROP POLICY IF EXISTS "purchase items read" ON public.purchase_items;
DROP POLICY IF EXISTS "purchase items insert" ON public.purchase_items;
DROP POLICY IF EXISTS "purchase items update" ON public.purchase_items;
DROP POLICY IF EXISTS "purchase items delete" ON public.purchase_items;
CREATE POLICY purchase_items_read_inventory
  ON public.purchase_items FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
CREATE POLICY purchase_items_insert_inventory
  ON public.purchase_items FOR INSERT TO authenticated
  WITH CHECK (public.can_write(tenant_id, 'inventory'));
CREATE POLICY purchase_items_update_inventory
  ON public.purchase_items FOR UPDATE TO authenticated
  USING (public.can_write(tenant_id, 'inventory'))
  WITH CHECK (public.can_write(tenant_id, 'inventory'));
CREATE POLICY purchase_items_delete_drafts_inventory
  ON public.purchase_items FOR DELETE TO authenticated
  USING (
    public.can_write(tenant_id, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.purchases p
      WHERE p.id = purchase_items.purchase_id
        AND p.tenant_id = purchase_items.tenant_id
        AND p.status = 'draft'
    )
  );

DROP POLICY IF EXISTS "movements read" ON public.inventory_movements;
CREATE POLICY movements_read_inventory
  ON public.inventory_movements FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));

DROP POLICY IF EXISTS "members read inventory cost layers" ON public.inventory_cost_layers;
CREATE POLICY members_read_inventory_cost_layers
  ON public.inventory_cost_layers FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
DROP POLICY IF EXISTS "members read inventory cost allocations" ON public.inventory_cost_allocations;
CREATE POLICY members_read_inventory_cost_allocations
  ON public.inventory_cost_allocations FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));

-- Backfill missing FIFO layers for historical purchase movements before allowing
-- invoice cancellation. Existing allocations are subtracted from remaining stock.
INSERT INTO public.inventory_cost_layers (
  tenant_id, branch_id, ingredient_id, source_movement_id,
  received_at, original_quantity, remaining_quantity, unit_cost
)
SELECT
  m.tenant_id,
  m.branch_id,
  m.ingredient_id,
  m.id,
  m.created_at,
  m.quantity,
  greatest(m.quantity - coalesce(sum(a.quantity), 0), 0),
  m.unit_cost
FROM public.inventory_movements m
LEFT JOIN public.inventory_cost_allocations a ON a.movement_id = m.id
WHERE m.movement_type = 'purchase'
  AND m.quantity > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.inventory_cost_layers l
    WHERE l.source_movement_id = m.id
  )
GROUP BY m.id, m.tenant_id, m.branch_id, m.ingredient_id, m.created_at, m.quantity, m.unit_cost;

CREATE POLICY expenses_read_purchase_invoices
  ON public.expenses FOR SELECT TO authenticated
  USING (purchase_id IS NOT NULL AND public.has_module(tenant_id, 'inventory'));

-- Recalculate invoice totals from line items, including invoice-level tax and discount.
CREATE OR REPLACE FUNCTION public.purchase_item_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pid uuid;
  v_subtotal numeric(14,2);
  v_discount numeric(14,2);
  v_tax numeric(14,2);
BEGIN
  FOREACH v_pid IN ARRAY ARRAY_REMOVE(ARRAY[
    CASE WHEN TG_OP <> 'INSERT' THEN OLD.purchase_id END,
    CASE WHEN TG_OP <> 'DELETE' THEN NEW.purchase_id END
  ], NULL)
  LOOP
    SELECT
      COALESCE((SELECT SUM(line_total) FROM public.purchase_items WHERE purchase_id = v_pid), 0),
      p.discount_amount,
      p.tax_amount
    INTO v_subtotal, v_discount, v_tax
    FROM public.purchases p
    WHERE p.id = v_pid
    FOR UPDATE;

    IF v_discount > v_subtotal THEN
      RAISE EXCEPTION 'الخصم لا يمكن أن يتجاوز إجمالي الأصناف';
    END IF;

    UPDATE public.purchases
    SET subtotal_amount = v_subtotal,
        total_amount = round(v_subtotal - v_discount + v_tax, 2)
    WHERE id = v_pid;
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.purchase_invoice_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  IF current_setting('cafeos.purchase_payment_write', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.paid_amount IS DISTINCT FROM OLD.paid_amount THEN
    RAISE EXCEPTION 'يتم تحديث المدفوع من سجل الدفعات فقط';
  END IF;

  IF NEW.supplier_credit_amount IS DISTINCT FROM OLD.supplier_credit_amount
     AND NOT (
       NEW.status = 'cancelled'
       AND OLD.status = 'received'
       AND NEW.supplier_credit_amount = OLD.paid_amount
     ) THEN
    RAISE EXCEPTION 'رصيد المورد يتحدث من خلال إلغاء الفاتورة فقط';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT m.role INTO v_role
    FROM public.memberships m
    WHERE m.tenant_id = OLD.tenant_id
      AND m.user_id = auth.uid()
      AND m.is_active
      AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = OLD.branch_id)
    LIMIT 1;

    IF v_role IS NULL OR v_role NOT IN ('owner','manager') THEN
      RAISE EXCEPTION 'اعتماد أو إلغاء فواتير الشراء متاح للمالك أو المدير فقط';
    END IF;

    IF NEW.status = 'received' THEN
      IF OLD.status <> 'draft' THEN
        RAISE EXCEPTION 'لا يمكن اعتماد الفاتورة إلا مرة واحدة';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.purchase_items i WHERE i.purchase_id = OLD.id) THEN
        RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل قبل حفظ الفاتورة';
      END IF;
      IF OLD.total_amount <= 0 THEN
        RAISE EXCEPTION 'إجمالي الفاتورة يجب أن يكون أكبر من صفر';
      END IF;
      NEW.received_at := COALESCE(NEW.received_at, now());
    ELSIF NEW.status = 'cancelled' THEN
      IF OLD.status NOT IN ('draft','received') THEN
        RAISE EXCEPTION 'الفاتورة ملغاة بالفعل';
      END IF;
      IF char_length(btrim(COALESCE(NEW.cancellation_reason,''))) < 3 THEN
        RAISE EXCEPTION 'اكتب سبب إلغاء الفاتورة';
      END IF;
      IF OLD.status = 'received' AND (
        (SELECT count(*) FROM public.purchase_items pi WHERE pi.purchase_id = OLD.id AND pi.tenant_id = OLD.tenant_id)
        <>
        (SELECT count(*) FROM public.inventory_movements m WHERE m.reference_id = OLD.id AND m.tenant_id = OLD.tenant_id AND m.movement_type = 'purchase')
      ) THEN
        RAISE EXCEPTION 'لا يمكن إلغاء الفاتورة: سجل حركات الشراء غير مكتمل';
      END IF;
      IF OLD.status = 'received' AND EXISTS (
        SELECT 1
        FROM public.inventory_movements m
        JOIN public.inventory_cost_layers l ON l.source_movement_id = m.id
        WHERE m.reference_id = OLD.id
          AND m.tenant_id = OLD.tenant_id
          AND m.movement_type = 'purchase'
          AND l.remaining_quantity < l.original_quantity
      ) THEN
        RAISE EXCEPTION 'لا يمكن إلغاء الفاتورة بعد استهلاك جزء من دفعتها؛ استخدم مرتجع المورد لتسوية الكمية المتبقية';
      END IF;
      IF OLD.status = 'received' AND EXISTS (
        SELECT 1
        FROM public.inventory_movements m
        LEFT JOIN public.inventory_cost_layers l ON l.source_movement_id = m.id
        WHERE m.reference_id = OLD.id
          AND m.tenant_id = OLD.tenant_id
          AND m.movement_type = 'purchase'
          AND l.id IS NULL
      ) THEN
        RAISE EXCEPTION 'لا يمكن إلغاء الفاتورة قبل اكتمال طبقات FIFO';
      END IF;
      IF OLD.status = 'received' AND OLD.paid_amount > 0 THEN
        NEW.supplier_credit_amount := OLD.paid_amount;
      END IF;
    ELSE
      RAISE EXCEPTION 'حالة الفاتورة غير مسموح بها';
    END IF;
  END IF;

  IF OLD.status <> 'draft' AND (
    NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
    OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
    OR NEW.reference_number IS DISTINCT FROM OLD.reference_number
    OR NEW.invoice_date IS DISTINCT FROM OLD.invoice_date
    OR NEW.subtotal_amount IS DISTINCT FROM OLD.subtotal_amount
    OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
    OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
    OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
    OR NEW.notes IS DISTINCT FROM OLD.notes
  ) THEN
    RAISE EXCEPTION 'الفاتورة المحفوظة لا تعدل؛ استخدم الإلغاء بحركة عكسية';
  END IF;

  IF NEW.discount_amount > NEW.subtotal_amount THEN
    RAISE EXCEPTION 'الخصم لا يمكن أن يتجاوز إجمالي الأصناف';
  END IF;
  NEW.total_amount := round(NEW.subtotal_amount - NEW.discount_amount + NEW.tax_amount, 2);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_purchase_invoice_guard ON public.purchases;
CREATE TRIGGER trg_purchase_invoice_guard
BEFORE UPDATE ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.purchase_invoice_guard();

-- Payment entries update the invoice balance and, when paid from the active
-- register shift, create the corresponding immutable cash withdrawal.
CREATE OR REPLACE FUNCTION public.apply_purchase_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_purchase public.purchases%ROWTYPE;
  v_new_paid numeric(14,2);
BEGIN
  SELECT * INTO v_purchase
  FROM public.purchases
  WHERE id = NEW.purchase_id AND tenant_id = NEW.tenant_id
  FOR UPDATE;

  IF NOT FOUND OR v_purchase.status <> 'received' THEN
    RAISE EXCEPTION 'لا يمكن دفع فاتورة غير محفوظة أو ملغاة';
  END IF;

  v_new_paid := v_purchase.paid_amount + NEW.amount;
  IF v_new_paid > v_purchase.total_amount THEN
    RAISE EXCEPTION 'قيمة الدفعة تتجاوز المبلغ المتبقي على الفاتورة';
  END IF;

  PERFORM set_config('cafeos.purchase_payment_write', 'on', true);
  UPDATE public.purchases
  SET paid_amount = v_new_paid
  WHERE id = NEW.purchase_id AND tenant_id = NEW.tenant_id;
  PERFORM set_config('cafeos.purchase_payment_write', 'off', true);

  IF NEW.source_type = 'cash_session' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.cash_sessions s
      WHERE s.id = NEW.cash_session_id
        AND s.tenant_id = NEW.tenant_id
        AND s.branch_id = NEW.branch_id
        AND s.status = 'open'
    ) THEN
      RAISE EXCEPTION 'لا يمكن السداد من وردية غير مفتوحة أو لا تخص هذا الفرع';
    END IF;

    INSERT INTO public.cash_movements (
      tenant_id, branch_id, cash_session_id, movement_type, amount, reason, created_by
    )
    VALUES (
      NEW.tenant_id,
      NEW.branch_id,
      NEW.cash_session_id,
      'withdrawal',
      NEW.amount,
      'سداد فاتورة مشتريات ' || COALESCE(v_purchase.reference_number, NEW.purchase_id::text),
      NEW.created_by
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_purchase_payment() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_apply_purchase_payment
AFTER INSERT ON public.purchase_payments
FOR EACH ROW EXECUTE FUNCTION public.apply_purchase_payment();

-- Final invoice save posts stock exactly once and creates the full-value expense.
-- Cancelling a received invoice posts a positive stock reversal and a negative
-- expense reversal, preserving both original records for audit.
CREATE OR REPLACE FUNCTION public.purchase_after_receive()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expense_id uuid;
  v_item record;
BEGIN
  IF NEW.status = 'received' AND OLD.status = 'draft' THEN
    INSERT INTO public.inventory_movements (
      tenant_id, branch_id, ingredient_id, movement_type, quantity,
      unit_cost, reference_id, notes, created_by
    )
    SELECT
      NEW.tenant_id, NEW.branch_id, pi.ingredient_id, 'purchase',
      pi.quantity, pi.unit_cost, NEW.id,
      'إضافة مخزون من فاتورة شراء ' || COALESCE(NEW.reference_number, NEW.id::text),
      auth.uid()
    FROM public.purchase_items pi
    WHERE pi.purchase_id = NEW.id AND pi.tenant_id = NEW.tenant_id;

    INSERT INTO public.expenses (
      tenant_id, branch_id, category, description, amount,
      spent_at, created_by, purchase_id
    )
    VALUES (
      NEW.tenant_id,
      NEW.branch_id,
      'مشتريات خامات',
      'فاتورة شراء ' || COALESCE(NEW.reference_number, NEW.id::text),
      NEW.total_amount,
      NEW.invoice_date,
      auth.uid(),
      NEW.id
    );
  ELSIF NEW.status = 'cancelled' AND OLD.status = 'received' THEN
    FOR v_item IN
      SELECT
        m.ingredient_id,
        m.quantity,
        m.unit_cost,
        l.id AS cost_layer_id
      FROM public.inventory_movements m
      JOIN public.inventory_cost_layers l
        ON l.source_movement_id = m.id
      WHERE m.reference_id = NEW.id
        AND m.tenant_id = NEW.tenant_id
        AND m.movement_type = 'purchase'
      ORDER BY m.created_at, m.id
      FOR UPDATE OF l
    LOOP
      UPDATE public.inventory_cost_layers
      SET remaining_quantity = 0
      WHERE id = v_item.cost_layer_id;

      INSERT INTO public.inventory_movements (
        tenant_id, branch_id, ingredient_id, movement_type, quantity,
        unit_cost, reference_id, notes, created_by
      )
      VALUES (
        NEW.tenant_id, NEW.branch_id, v_item.ingredient_id, 'adjustment',
        -v_item.quantity, v_item.unit_cost, NEW.id,
        'عكس مخزون بسبب إلغاء فاتورة شراء: ' || NEW.cancellation_reason,
        auth.uid()
      );
    END LOOP;

    SELECT id INTO v_expense_id
    FROM public.expenses
    WHERE purchase_id = NEW.id AND tenant_id = NEW.tenant_id;

    IF v_expense_id IS NOT NULL THEN
      INSERT INTO public.expenses (
        tenant_id, branch_id, category, description, amount,
        spent_at, created_by, reversal_of
      )
      VALUES (
        NEW.tenant_id,
        NEW.branch_id,
        'عكس مشتريات خامات',
        'عكس فاتورة شراء ' || COALESCE(NEW.reference_number, NEW.id::text)
          || ' — ' || NEW.cancellation_reason,
        -NEW.total_amount,
        (now() AT TIME ZONE 'Africa/Cairo')::date,
        auth.uid(),
        v_expense_id
      );
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

-- Invoice cancellation removes only its own untouched FIFO layer; it must not
-- consume an older unrelated layer through the generic FIFO trigger.
DROP TRIGGER IF EXISTS trg_consume_inventory_cost_layers ON public.inventory_movements;
CREATE TRIGGER trg_consume_inventory_cost_layers
AFTER INSERT ON public.inventory_movements
FOR EACH ROW
WHEN (
  NEW.quantity < 0
  AND COALESCE(NEW.notes, '') NOT LIKE 'عكس مخزون بسبب إلغاء فاتورة شراء%'
)
EXECUTE FUNCTION public.consume_inventory_cost_layers();

-- Existing trigger name is retained so deployments replace, rather than duplicate, it.
DROP TRIGGER IF EXISTS trg_purchase_after_receive ON public.purchases;
CREATE TRIGGER trg_purchase_after_receive
AFTER UPDATE OF status ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.purchase_after_receive();

-- Purchase invoice expenses are system-generated and must not be deleted manually.
CREATE OR REPLACE FUNCTION public.protect_purchase_expense()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.purchase_id IS NOT NULL OR OLD.reversal_of IS NOT NULL THEN
    RAISE EXCEPTION 'مصروف فاتورة الشراء لا يحذف أو يعدل؛ ألغِ الفاتورة بحركة عكسية';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_protect_purchase_expense
BEFORE UPDATE OR DELETE ON public.expenses
FOR EACH ROW EXECUTE FUNCTION public.protect_purchase_expense();

-- Keep the audit trail for payments and invoice attachments.
CREATE TRIGGER trg_audit_purchase_payments
AFTER INSERT ON public.purchase_payments
FOR EACH ROW EXECUTE FUNCTION public.audit_row();
CREATE TRIGGER trg_audit_purchase_attachments
AFTER INSERT ON public.purchase_attachments
FOR EACH ROW EXECUTE FUNCTION public.audit_row();


-- Pending waste/damage removals are not deducted until an owner or manager approves.
CREATE TABLE public.inventory_adjustment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  request_type text NOT NULL CHECK (request_type IN ('waste','damage','other_use')),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id, tenant_id) REFERENCES public.branches(id, tenant_id),
  FOREIGN KEY (ingredient_id, tenant_id) REFERENCES public.ingredients(id, tenant_id)
);
CREATE INDEX inventory_adjustment_requests_pending_idx
  ON public.inventory_adjustment_requests(tenant_id, branch_id, status, created_at DESC);

ALTER TABLE public.inventory_adjustment_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_adjustment_requests FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.inventory_adjustment_requests TO authenticated;
GRANT ALL ON public.inventory_adjustment_requests TO service_role;

CREATE POLICY inventory_adjustment_requests_read
  ON public.inventory_adjustment_requests FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
CREATE POLICY inventory_adjustment_requests_create
  ON public.inventory_adjustment_requests FOR INSERT TO authenticated
  WITH CHECK (
    public.can_write(tenant_id, 'inventory')
    AND created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = inventory_adjustment_requests.tenant_id
        AND m.user_id = auth.uid()
        AND m.is_active
        AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = inventory_adjustment_requests.branch_id)
    )
  );

CREATE OR REPLACE FUNCTION public.review_inventory_adjustment_request(
  _request uuid,
  _approve boolean,
  _review_notes text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.inventory_adjustment_requests%ROWTYPE;
  v_role text;
  v_available numeric(14,3);
BEGIN
  SELECT * INTO v_request
  FROM public.inventory_adjustment_requests
  WHERE id = _request
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'طلب الحركة غير موجود'; END IF;

  SELECT m.role INTO v_role
  FROM public.memberships m
  WHERE m.tenant_id = v_request.tenant_id
    AND m.user_id = auth.uid()
    AND m.is_active
    AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_request.branch_id)
  LIMIT 1;

  IF v_role IS NULL OR v_role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'اعتماد الهالك والتالف متاح للمالك أو المدير فقط';
  END IF;
  IF v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'تمت مراجعة هذا الطلب بالفعل';
  END IF;

  IF _approve THEN
    SELECT COALESCE(s.quantity, 0) INTO v_available
    FROM public.v_ingredient_stock s
    WHERE s.tenant_id = v_request.tenant_id
      AND s.branch_id = v_request.branch_id
      AND s.ingredient_id = v_request.ingredient_id;

    IF COALESCE(v_available, 0) < v_request.quantity THEN
      RAISE EXCEPTION 'الرصيد الحالي لا يكفي لاعتماد الكمية المطلوبة';
    END IF;

    INSERT INTO public.inventory_movements (
      tenant_id, branch_id, ingredient_id, movement_type,
      quantity, unit_cost, reference_id, notes, created_by
    )
    VALUES (
      v_request.tenant_id,
      v_request.branch_id,
      v_request.ingredient_id,
      'waste',
      -v_request.quantity,
      v_request.unit_cost,
      v_request.id,
      v_request.request_type || ': ' || v_request.reason,
      auth.uid()
    );

    UPDATE public.inventory_adjustment_requests
    SET status = 'approved', reviewed_by = auth.uid(),
        reviewed_at = now(), review_notes = NULLIF(btrim(_review_notes), '')
    WHERE id = _request;
  ELSE
    UPDATE public.inventory_adjustment_requests
    SET status = 'rejected', reviewed_by = auth.uid(),
        reviewed_at = now(), review_notes = NULLIF(btrim(_review_notes), '')
    WHERE id = _request;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.review_inventory_adjustment_request(uuid, boolean, text)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_inventory_adjustment_request(uuid, boolean, text)
TO authenticated;

CREATE TABLE public.inventory_stocktakes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected')),
  notes text,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id, tenant_id) REFERENCES public.branches(id, tenant_id)
);
CREATE INDEX inventory_stocktakes_tenant_date_idx
  ON public.inventory_stocktakes(tenant_id, branch_id, created_at DESC);

CREATE TABLE public.inventory_stocktake_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  stocktake_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  expected_quantity numeric(14,3) NOT NULL DEFAULT 0,
  counted_quantity numeric(14,3) NOT NULL CHECK (counted_quantity >= 0),
  variance numeric(14,3) GENERATED ALWAYS AS (counted_quantity - expected_quantity) STORED,
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (stocktake_id) REFERENCES public.inventory_stocktakes(id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, tenant_id) REFERENCES public.branches(id, tenant_id),
  FOREIGN KEY (ingredient_id, tenant_id) REFERENCES public.ingredients(id, tenant_id),
  UNIQUE (stocktake_id, ingredient_id)
);
CREATE INDEX inventory_stocktake_items_parent_idx
  ON public.inventory_stocktake_items(stocktake_id, ingredient_id);

ALTER TABLE public.inventory_stocktakes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_stocktake_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_stocktakes, public.inventory_stocktake_items FROM PUBLIC, anon;
GRANT SELECT ON public.inventory_stocktakes, public.inventory_stocktake_items TO authenticated;
GRANT ALL ON public.inventory_stocktakes, public.inventory_stocktake_items TO service_role;

CREATE POLICY inventory_stocktakes_read
  ON public.inventory_stocktakes FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
CREATE POLICY inventory_stocktake_items_read
  ON public.inventory_stocktake_items FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
CREATE POLICY inventory_stocktake_items_update_draft
  ON public.inventory_stocktake_items FOR UPDATE TO authenticated
  USING (
    public.can_write(tenant_id, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.inventory_stocktakes s
      WHERE s.id = inventory_stocktake_items.stocktake_id
        AND s.tenant_id = inventory_stocktake_items.tenant_id
        AND s.status = 'draft'
    )
  )
  WITH CHECK (
    public.can_write(tenant_id, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.inventory_stocktakes s
      WHERE s.id = inventory_stocktake_items.stocktake_id
        AND s.tenant_id = inventory_stocktake_items.tenant_id
        AND s.status = 'draft'
    )
  );

CREATE OR REPLACE FUNCTION public.create_inventory_stocktake(
  _tenant uuid,
  _branch uuid,
  _ingredient uuid DEFAULT NULL,
  _notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stocktake uuid;
BEGIN
  IF NOT public.can_write(_tenant, 'inventory') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إنشاء جرد';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.branches b
    WHERE b.id = _branch AND b.tenant_id = _tenant
  ) THEN RAISE EXCEPTION 'الفرع غير صحيح'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.tenant_id = _tenant
      AND m.user_id = auth.uid()
      AND m.is_active
      AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = _branch)
  ) THEN RAISE EXCEPTION 'لا تملك صلاحية الوصول إلى مخزون هذا الفرع'; END IF;

  INSERT INTO public.inventory_stocktakes (tenant_id, branch_id, notes, created_by)
  VALUES (_tenant, _branch, NULLIF(btrim(_notes), ''), auth.uid())
  RETURNING id INTO v_stocktake;

  INSERT INTO public.inventory_stocktake_items (
    tenant_id, stocktake_id, branch_id, ingredient_id,
    expected_quantity, counted_quantity, unit_cost
  )
  SELECT
    i.tenant_id,
    v_stocktake,
    _branch,
    i.id,
    COALESCE(s.quantity, 0),
    COALESCE(s.quantity, 0),
    COALESCE(i.cost_per_base_unit, 0)
  FROM public.ingredients i
  LEFT JOIN public.v_ingredient_stock s
    ON s.tenant_id = i.tenant_id
   AND s.branch_id = _branch
   AND s.ingredient_id = i.id
  WHERE i.tenant_id = _tenant
    AND i.is_active
    AND (_ingredient IS NULL OR i.id = _ingredient);

  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_stocktake_items WHERE stocktake_id = v_stocktake
  ) THEN
    RAISE EXCEPTION 'لا توجد خامات متاحة للجرد';
  END IF;

  RETURN v_stocktake;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_inventory_stocktake(_stocktake uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_take public.inventory_stocktakes%ROWTYPE;
BEGIN
  SELECT * INTO v_take
  FROM public.inventory_stocktakes
  WHERE id = _stocktake
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'عملية الجرد غير موجودة'; END IF;
  IF NOT public.can_write(v_take.tenant_id, 'inventory')
     OR NOT EXISTS (
       SELECT 1 FROM public.memberships m
       WHERE m.tenant_id = v_take.tenant_id
         AND m.user_id = auth.uid()
         AND m.is_active
         AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_take.branch_id)
     ) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إرسال الجرد للمراجعة';
  END IF;
  IF v_take.status <> 'draft' THEN RAISE EXCEPTION 'حالة الجرد لا تسمح بالإرسال'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inventory_stocktake_items WHERE stocktake_id = _stocktake) THEN
    RAISE EXCEPTION 'الجرد لا يحتوي على أصناف';
  END IF;

  UPDATE public.inventory_stocktakes
  SET status = 'submitted', submitted_at = now()
  WHERE id = _stocktake;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_inventory_stocktake(
  _stocktake uuid,
  _approve boolean,
  _review_notes text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_take public.inventory_stocktakes%ROWTYPE;
  v_item record;
  v_role text;
  v_available numeric(14,3);
BEGIN
  SELECT * INTO v_take
  FROM public.inventory_stocktakes
  WHERE id = _stocktake
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'عملية الجرد غير موجودة'; END IF;

  SELECT m.role INTO v_role
  FROM public.memberships m
  WHERE m.tenant_id = v_take.tenant_id
    AND m.user_id = auth.uid()
    AND m.is_active
    AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = v_take.branch_id)
  LIMIT 1;

  IF v_role IS NULL OR v_role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'اعتماد الجرد متاح للمالك أو المدير فقط';
  END IF;
  IF v_take.status <> 'submitted' THEN
    RAISE EXCEPTION 'الجرد ليس في انتظار الاعتماد';
  END IF;

  IF _approve THEN
    FOR v_item IN
      SELECT ingredient_id, variance, unit_cost
      FROM public.inventory_stocktake_items
      WHERE stocktake_id = _stocktake
      ORDER BY ingredient_id
    LOOP
      IF v_item.variance < 0 THEN
        SELECT COALESCE(s.quantity, 0) INTO v_available
        FROM public.v_ingredient_stock s
        WHERE s.tenant_id = v_take.tenant_id
          AND s.branch_id = v_take.branch_id
          AND s.ingredient_id = v_item.ingredient_id;
        IF COALESCE(v_available, 0) < abs(v_item.variance) THEN
          RAISE EXCEPTION 'فرق الجرد يتجاوز الرصيد المتاح للصنف %', v_item.ingredient_id;
        END IF;
      END IF;

      IF v_item.variance <> 0 THEN
        INSERT INTO public.inventory_movements (
          tenant_id, branch_id, ingredient_id, movement_type,
          quantity, unit_cost, reference_id, notes, created_by
        )
        VALUES (
          v_take.tenant_id, v_take.branch_id, v_item.ingredient_id, 'adjustment',
          v_item.variance, v_item.unit_cost, v_take.id,
          'تسوية فرق جرد معتمد', auth.uid()
        );
      END IF;
    END LOOP;

    UPDATE public.inventory_stocktakes
    SET status = 'approved', reviewed_by = auth.uid(),
        reviewed_at = now(), review_notes = NULLIF(btrim(_review_notes), '')
    WHERE id = _stocktake;
  ELSE
    UPDATE public.inventory_stocktakes
    SET status = 'rejected', reviewed_by = auth.uid(),
        reviewed_at = now(), review_notes = NULLIF(btrim(_review_notes), '')
    WHERE id = _stocktake;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.create_inventory_stocktake(uuid, uuid, uuid, text)
FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_inventory_stocktake(uuid)
FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.review_inventory_stocktake(uuid, boolean, text)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_inventory_stocktake(uuid, uuid, uuid, text)
TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_inventory_stocktake(uuid)
TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_inventory_stocktake(uuid, boolean, text)
TO authenticated;

CREATE TRIGGER trg_audit_inventory_adjustment_requests
AFTER INSERT ON public.inventory_adjustment_requests
FOR EACH ROW EXECUTE FUNCTION public.audit_row();
CREATE TRIGGER trg_audit_inventory_stocktakes
AFTER INSERT ON public.inventory_stocktakes
FOR EACH ROW EXECUTE FUNCTION public.audit_row();


-- Supplier return and exchange operations retain their own audit records.
ALTER TABLE public.inventory_movements
  DROP CONSTRAINT IF EXISTS inventory_movements_movement_type_check;
ALTER TABLE public.inventory_movements
  ADD CONSTRAINT inventory_movements_movement_type_check
  CHECK (movement_type IN ('purchase','sale','waste','adjustment','transfer_in','transfer_out','supplier_return','supplier_exchange'));

ALTER TABLE public.inventory_movements
  DROP CONSTRAINT IF EXISTS inventory_movements_check;
ALTER TABLE public.inventory_movements
  ADD CONSTRAINT inventory_movements_direction_check
  CHECK (
    (movement_type IN ('purchase','transfer_in','supplier_exchange') AND quantity > 0)
    OR (movement_type IN ('sale','waste','transfer_out','supplier_return') AND quantity < 0)
    OR movement_type = 'adjustment'
  );

CREATE TABLE public.supplier_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  purchase_id uuid,
  operation_type text NOT NULL CHECK (operation_type IN ('return','exchange')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','rejected')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  supplier_reference text,
  total_return_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_return_amount >= 0),
  total_replacement_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_replacement_amount >= 0),
  supplier_credit_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (supplier_credit_amount >= 0),
  amount_due_to_supplier numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount_due_to_supplier >= 0),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id, tenant_id) REFERENCES public.branches(id, tenant_id),
  FOREIGN KEY (supplier_id, tenant_id) REFERENCES public.suppliers(id, tenant_id),
  FOREIGN KEY (purchase_id, tenant_id) REFERENCES public.purchases(id, tenant_id) ON DELETE RESTRICT,
  UNIQUE (id, tenant_id)
);
CREATE INDEX supplier_returns_tenant_branch_date_idx
  ON public.supplier_returns(tenant_id, branch_id, created_at DESC);

CREATE TABLE public.supplier_return_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  return_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  item_type text NOT NULL CHECK (item_type IN ('returned','replacement')),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_cost numeric(14,4) NOT NULL CHECK (unit_cost >= 0),
  line_total numeric(14,2) GENERATED ALWAYS AS (round(quantity * unit_cost, 2)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (return_id, tenant_id) REFERENCES public.supplier_returns(id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (ingredient_id, tenant_id) REFERENCES public.ingredients(id, tenant_id)
);

CREATE INDEX supplier_return_items_parent_idx
  ON public.supplier_return_items(return_id, item_type);

ALTER TABLE public.supplier_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_return_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.supplier_returns, public.supplier_return_items FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.supplier_returns TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.supplier_return_items TO authenticated;
GRANT ALL ON public.supplier_returns, public.supplier_return_items TO service_role;

CREATE POLICY supplier_returns_read_inventory
  ON public.supplier_returns FOR SELECT TO authenticated
  USING (
    public.has_module(tenant_id, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = supplier_returns.tenant_id
        AND m.user_id = auth.uid()
        AND m.is_active
        AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = supplier_returns.branch_id)
    )
  );
CREATE POLICY supplier_returns_insert_inventory
  ON public.supplier_returns FOR INSERT TO authenticated
  WITH CHECK (
    public.can_write(tenant_id, 'inventory')
    AND created_by = auth.uid()
    AND status = 'draft'
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = supplier_returns.tenant_id
        AND m.user_id = auth.uid()
        AND m.is_active
        AND m.role IN ('owner','manager')
        AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = supplier_returns.branch_id)
    )
  );
CREATE POLICY supplier_returns_update_draft
  ON public.supplier_returns FOR UPDATE TO authenticated
  USING (
    public.can_write(tenant_id, 'inventory')
    AND status = 'draft'
    AND created_by = auth.uid()
  )
  WITH CHECK (
    public.can_write(tenant_id, 'inventory')
    AND status = 'draft'
    AND created_by = auth.uid()
  );

CREATE POLICY supplier_return_items_read_inventory
  ON public.supplier_return_items FOR SELECT TO authenticated
  USING (public.has_module(tenant_id, 'inventory'));
CREATE POLICY supplier_return_items_insert_draft
  ON public.supplier_return_items FOR INSERT TO authenticated
  WITH CHECK (
    public.can_write(tenant_id, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.supplier_returns r
      WHERE r.id = supplier_return_items.return_id
        AND r.tenant_id = supplier_return_items.tenant_id
        AND r.status = 'draft'
        AND r.created_by = auth.uid()
    )
  );
CREATE POLICY supplier_return_items_update_draft
  ON public.supplier_return_items FOR UPDATE TO authenticated
  USING (
    public.can_write(tenant_id, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.supplier_returns r
      WHERE r.id = supplier_return_items.return_id
        AND r.tenant_id = supplier_return_items.tenant_id
        AND r.status = 'draft'
        AND r.created_by = auth.uid()
    )
  )
  WITH CHECK (
    public.can_write(tenant_id, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.supplier_returns r
      WHERE r.id = supplier_return_items.return_id
        AND r.tenant_id = supplier_return_items.tenant_id
        AND r.status = 'draft'
        AND r.created_by = auth.uid()
    )
  );
CREATE POLICY supplier_return_items_delete_draft
  ON public.supplier_return_items FOR DELETE TO authenticated
  USING (
    public.can_write(tenant_id, 'inventory')
    AND EXISTS (
      SELECT 1 FROM public.supplier_returns r
      WHERE r.id = supplier_return_items.return_id
        AND r.tenant_id = supplier_return_items.tenant_id
        AND r.status = 'draft'
        AND r.created_by = auth.uid()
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
SET search_path = public
AS $$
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
      tenant_id, branch_id, category, description, amount, spent_at, created_by
    )
    VALUES (
      v_return.tenant_id, v_return.branch_id, 'مرتجع مشتريات',
      'مرتجع للمورد: ' || v_return.reason, -v_return_total,
      (now() AT TIME ZONE 'Africa/Cairo')::date, auth.uid()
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
$$;

REVOKE ALL ON FUNCTION public.review_supplier_return(uuid, boolean, text)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_supplier_return(uuid, boolean, text)
TO authenticated;

CREATE TRIGGER trg_audit_supplier_returns
AFTER INSERT ON public.supplier_returns
FOR EACH ROW EXECUTE FUNCTION public.audit_row();
