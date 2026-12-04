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
AS $
  SELECT CASE _role
    WHEN 'owner' THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','suppliers','expenses','reports','employees','settings']
    WHEN 'manager' THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','suppliers','expenses','reports']
    WHEN 'cashier' THEN ARRAY['pos']
    WHEN 'barista' THEN ARRAY['pos']
    WHEN 'inventory_manager' THEN ARRAY['dashboard','inventory','suppliers']
  END
$;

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
      SELECT ingredient_id, quantity, unit_cost
      FROM public.purchase_items
      WHERE purchase_id = NEW.id AND tenant_id = NEW.tenant_id
    LOOP
      INSERT INTO public.inventory_movements (
        tenant_id, branch_id, ingredient_id, movement_type, quantity,
        unit_cost, reference_id, notes, created_by
      )
      VALUES (
        NEW.tenant_id, NEW.branch_id, v_item.ingredient_id, 'adjustment',
        v_item.quantity, v_item.unit_cost, NEW.id,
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
