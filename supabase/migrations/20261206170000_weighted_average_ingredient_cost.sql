-- Moving weighted-average ingredient costing driven by the inventory ledger.
-- Purchase invoice quantities are already normalized to each ingredient's base unit
-- by the purchase form (kg -> g, litre -> ml, etc.) before purchase_items are inserted.

-- The compact SQL test fixture does not load the full catalog migration;
-- these no-op guards make the costing migration independently testable there.
CREATE TABLE IF NOT EXISTS public.units (
  code text PRIMARY KEY,
  name_ar text,
  dimension text NOT NULL,
  factor_to_base numeric NOT NULL,
  sort_order integer
);
INSERT INTO public.units (code, name_ar, dimension, factor_to_base, sort_order) VALUES
  ('g','جرام','mass',1,1), ('kg','كيلو','mass',1000,2),
  ('ml','مللي','volume',1,3), ('l','لتر','volume',1000,4),
  ('pcs','قطعة','count',1,5), ('dozen','دستة','count',12,6)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.purchase_items
  ADD COLUMN IF NOT EXISTS purchase_total numeric(14,2) NOT NULL DEFAULT 0;

-- Backfill the exact line amount for older rows that predate purchase_total.
UPDATE public.purchase_items
SET purchase_total = line_total
WHERE purchase_total = 0
  AND line_total IS NOT NULL
  AND line_total <> 0;

ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS purchase_unit text NOT NULL DEFAULT 'g',
  ADD COLUMN IF NOT EXISTS purchase_quantity numeric(14,4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS purchase_price numeric(14,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS base_unit text NOT NULL DEFAULT 'g';

ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS has_received_purchase boolean NOT NULL DEFAULT false;

ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS base_unit text NOT NULL DEFAULT 'g';

CREATE TABLE IF NOT EXISTS public.ingredient_cost_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  ingredient_id uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE CASCADE,
  old_purchase_price numeric(14,4),
  new_purchase_price numeric(14,4) NOT NULL,
  old_purchase_quantity numeric(14,4),
  new_purchase_quantity numeric(14,4) NOT NULL,
  old_purchase_unit text,
  new_purchase_unit text NOT NULL,
  old_cost_per_base_unit numeric(20,8),
  new_cost_per_base_unit numeric(20,8) NOT NULL,
  changed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ingredient_cost_history
  ADD COLUMN IF NOT EXISTS source_type text,
  ADD COLUMN IF NOT EXISTS source_purchase_id uuid,
  ADD COLUMN IF NOT EXISTS supplier_id uuid,
  ADD COLUMN IF NOT EXISTS supplier_name text,
  ADD COLUMN IF NOT EXISTS purchase_unit_cost numeric(20,8),
  ADD COLUMN IF NOT EXISTS received_quantity_base numeric(20,6);

CREATE INDEX IF NOT EXISTS ingredient_cost_history_purchase_idx
  ON public.ingredient_cost_history(source_purchase_id)
  WHERE source_purchase_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.purchase_item_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $purchase_total$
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
      COALESCE((
        SELECT SUM(CASE
          WHEN purchase_total > 0 OR line_total = 0 THEN purchase_total
          ELSE line_total
        END)
        FROM public.purchase_items
        WHERE purchase_id = v_pid
      ), 0),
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
$purchase_total$;

-- Reference quantity/price only initialize a never-purchased ingredient.
-- Once an invoice has been received, ordinary edits to the reference fields
-- must not overwrite the ledger-derived cost.
CREATE OR REPLACE FUNCTION public.ingredient_compute_cost()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dim text;
  v_old_dim text;
  v_factor numeric;
  v_has_recipe_usage boolean := false;
BEGIN
  SELECT dimension::text, factor_to_base
    INTO v_dim, v_factor
  FROM public.units
  WHERE code = NEW.purchase_unit;

  IF v_dim IS NULL THEN
    RAISE EXCEPTION 'وحدة الشراء غير معروفة';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT dimension::text INTO v_old_dim
    FROM public.units WHERE code = OLD.base_unit;

    IF v_old_dim IS DISTINCT FROM v_dim THEN
      IF OLD.has_received_purchase THEN
        RAISE EXCEPTION 'لا يمكن تغيير نوع وحدة الخامة بعد تسجيل مشتريات فعلية';
      END IF;
      IF to_regclass('public.recipe_items') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.recipe_items WHERE ingredient_id = $1)'
          INTO v_has_recipe_usage USING NEW.id;
      END IF;
      IF NOT v_has_recipe_usage AND to_regclass('public.modifiers') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.modifiers WHERE ingredient_id = $1)'
          INTO v_has_recipe_usage USING NEW.id;
      END IF;
      IF v_has_recipe_usage THEN
        RAISE EXCEPTION 'لا يمكن تغيير نوع وحدة الخامة (وزن/حجم/عدد) لأنها مستخدمة في ريسبي';
      END IF;
    END IF;
  END IF;

  NEW.base_unit := CASE v_dim
    WHEN 'mass' THEN 'g'
    WHEN 'volume' THEN 'ml'
    ELSE 'pcs'
  END;

  IF current_setting('cafeos.purchase_cost_write', true) = 'on' THEN
    NULL;
  ELSIF TG_OP = 'UPDATE' AND OLD.has_received_purchase THEN
    NEW.cost_per_base_unit := OLD.cost_per_base_unit;
  ELSE
    NEW.cost_per_base_unit :=
      NEW.purchase_price / NULLIF(NEW.purchase_quantity * v_factor, 0);
  END IF;

  RETURN NEW;
END;
$$;

-- Keep the existing recipe cascade and ordinary manual-cost audit, but avoid
-- duplicating the richer invoice history row written by the ledger trigger.
CREATE OR REPLACE FUNCTION public.ingredient_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recipe uuid;
BEGIN
  IF NEW.cost_per_base_unit IS DISTINCT FROM OLD.cost_per_base_unit THEN
    IF current_setting('cafeos.purchase_cost_write', true) IS DISTINCT FROM 'on' THEN
      INSERT INTO public.ingredient_cost_history (
        tenant_id, ingredient_id,
        old_purchase_price, new_purchase_price,
        old_purchase_quantity, new_purchase_quantity,
        old_purchase_unit, new_purchase_unit,
        old_cost_per_base_unit, new_cost_per_base_unit, changed_by
      )
      VALUES (
        NEW.tenant_id, NEW.id,
        OLD.purchase_price, NEW.purchase_price,
        OLD.purchase_quantity, NEW.purchase_quantity,
        OLD.purchase_unit, NEW.purchase_unit,
        OLD.cost_per_base_unit, NEW.cost_per_base_unit, auth.uid()
      );
    END IF;

    IF to_regclass('public.recipe_items') IS NOT NULL THEN
      FOR v_recipe IN
        SELECT DISTINCT recipe_id
        FROM public.recipe_items
        WHERE ingredient_id = NEW.id
      LOOP
        IF to_regprocedure('public.recalc_recipe(uuid,text)') IS NOT NULL THEN
          EXECUTE 'SELECT public.recalc_recipe($1, $2)' USING v_recipe, 'ingredient_price_changed';
        END IF;
      END LOOP;
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_ingredient_compute ON public.ingredients;
CREATE TRIGGER trg_ingredient_compute
BEFORE INSERT OR UPDATE ON public.ingredients
FOR EACH ROW EXECUTE FUNCTION public.ingredient_compute_cost();

DROP TRIGGER IF EXISTS trg_ingredient_after_change ON public.ingredients;
CREATE TRIGGER trg_ingredient_after_change
AFTER UPDATE ON public.ingredients
FOR EACH ROW EXECUTE FUNCTION public.ingredient_after_change();

CREATE OR REPLACE FUNCTION public.apply_weighted_average_ingredient_cost()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_purchase public.purchases%ROWTYPE;
  v_ingredient public.ingredients%ROWTYPE;
  v_supplier_name text;
  v_balance_before numeric(20,6);
  v_cost_before numeric(20,8);
  v_cost_after numeric(20,8);
  v_layer_qty numeric(20,6);
  v_layer_value numeric(24,8);
BEGIN
  -- Only real invoice receipts and supplier replacement receipts set a new cost.
  IF NEW.quantity <= 0 OR NEW.movement_type NOT IN ('purchase','supplier_exchange') THEN
    -- Invoice cancellation and supplier returns remove stock. If they remove a
    -- remaining purchase layer, rebase the cost to the value of stock still held.
    IF NEW.quantity < 0
       AND (
         COALESCE(NEW.notes, '') LIKE 'عكس مخزون بسبب إلغاء فاتورة شراء%'
         OR NEW.movement_type = 'supplier_return'
       ) THEN
      SELECT *
        INTO v_ingredient
      FROM public.ingredients
      WHERE id = NEW.ingredient_id AND tenant_id = NEW.tenant_id
      FOR UPDATE;

      IF NOT FOUND THEN RETURN NEW; END IF;

      SELECT COALESCE(SUM(remaining_quantity), 0),
             COALESCE(SUM(remaining_quantity * unit_cost), 0)
        INTO v_layer_qty, v_layer_value
      FROM public.inventory_cost_layers
      WHERE tenant_id = NEW.tenant_id
        AND ingredient_id = NEW.ingredient_id
        AND remaining_quantity > 0;

      IF v_layer_qty > 0 THEN
        v_cost_after := v_layer_value / v_layer_qty;
      ELSE
        v_cost_after := v_ingredient.cost_per_base_unit;
      END IF;

      IF v_cost_after IS DISTINCT FROM v_ingredient.cost_per_base_unit THEN
        PERFORM set_config('cafeos.purchase_cost_write', 'on', true);
        UPDATE public.ingredients
        SET cost_per_base_unit = v_cost_after,
            has_received_purchase = true
        WHERE id = NEW.ingredient_id AND tenant_id = NEW.tenant_id;
        PERFORM set_config('cafeos.purchase_cost_write', 'off', true);

        INSERT INTO public.ingredient_cost_history (
          tenant_id, ingredient_id,
          old_purchase_price, new_purchase_price,
          old_purchase_quantity, new_purchase_quantity,
          old_purchase_unit, new_purchase_unit,
          old_cost_per_base_unit, new_cost_per_base_unit, changed_by,
          source_type, source_purchase_id, supplier_id, supplier_name,
          purchase_unit_cost, received_quantity_base
        )
        VALUES (
          NEW.tenant_id, NEW.ingredient_id,
          v_ingredient.purchase_price, v_ingredient.purchase_price,
          v_ingredient.purchase_quantity, v_ingredient.purchase_quantity,
          v_ingredient.purchase_unit, v_ingredient.base_unit,
          v_ingredient.cost_per_base_unit, v_cost_after, auth.uid(),
          CASE WHEN NEW.movement_type = 'supplier_return' THEN 'supplier_return' ELSE 'purchase_cancellation' END,
          NEW.reference_id, NULL, NULL, NEW.unit_cost, ABS(NEW.quantity)
        );
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Do not let unrelated positive stock adjustments masquerade as purchases.
  IF NEW.movement_type = 'purchase' THEN
    SELECT *
      INTO v_purchase
    FROM public.purchases
    WHERE id = NEW.reference_id
      AND tenant_id = NEW.tenant_id
      AND status = 'received';

    IF NOT FOUND THEN RETURN NEW; END IF;

    IF v_purchase.supplier_id IS NOT NULL THEN
      SELECT name INTO v_supplier_name
      FROM public.suppliers
      WHERE id = v_purchase.supplier_id
        AND tenant_id = v_purchase.tenant_id;
    END IF;
  ELSE
    v_supplier_name := 'استبدال مورد';
  END IF;

  SELECT *
    INTO v_ingredient
  FROM public.ingredients
  WHERE id = NEW.ingredient_id AND tenant_id = NEW.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الخامة غير موجودة عند تحديث تكلفة الشراء';
  END IF;

  -- The movement row is already visible to this AFTER trigger; subtract it
  -- to obtain the exact balance immediately before this receipt.
  SELECT GREATEST(COALESCE(SUM(quantity), 0) - NEW.quantity, 0)
    INTO v_balance_before
  FROM public.inventory_movements
  WHERE tenant_id = NEW.tenant_id
    AND ingredient_id = NEW.ingredient_id;

  v_cost_before := v_ingredient.cost_per_base_unit;

  IF v_balance_before <= 0 THEN
    -- First actual receipt wins over the reference estimate.
    v_cost_after := NEW.unit_cost;
  ELSE
    v_cost_after := (
      v_balance_before * v_cost_before + NEW.quantity * NEW.unit_cost
    ) / (v_balance_before + NEW.quantity);
  END IF;

  IF v_cost_after IS NULL OR v_cost_after < 0 THEN
    RAISE EXCEPTION 'تعذر حساب متوسط تكلفة الخامة';
  END IF;

  PERFORM set_config('cafeos.purchase_cost_write', 'on', true);
  UPDATE public.ingredients
  SET cost_per_base_unit = v_cost_after,
      has_received_purchase = true
  WHERE id = NEW.ingredient_id AND tenant_id = NEW.tenant_id;
  PERFORM set_config('cafeos.purchase_cost_write', 'off', true);

  INSERT INTO public.ingredient_cost_history (
    tenant_id, ingredient_id,
    old_purchase_price, new_purchase_price,
    old_purchase_quantity, new_purchase_quantity,
    old_purchase_unit, new_purchase_unit,
    old_cost_per_base_unit, new_cost_per_base_unit, changed_by,
    source_type, source_purchase_id, supplier_id, supplier_name,
    purchase_unit_cost, received_quantity_base
  )
  VALUES (
    NEW.tenant_id, NEW.ingredient_id,
    v_ingredient.purchase_price, NEW.unit_cost,
    v_ingredient.purchase_quantity, NEW.quantity,
    v_ingredient.purchase_unit, v_ingredient.base_unit,
    v_cost_before, v_cost_after, auth.uid(),
    CASE WHEN NEW.movement_type = 'purchase' THEN 'purchase_invoice' ELSE 'supplier_exchange' END,
    CASE WHEN NEW.movement_type = 'purchase' THEN NEW.reference_id ELSE NULL END,
    CASE WHEN NEW.movement_type = 'purchase' THEN v_purchase.supplier_id ELSE NULL END,
    v_supplier_name,
    NEW.unit_cost, NEW.quantity
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_weighted_average_ingredient_cost
  ON public.inventory_movements;
CREATE TRIGGER trg_apply_weighted_average_ingredient_cost
AFTER INSERT ON public.inventory_movements
FOR EACH ROW
EXECUTE FUNCTION public.apply_weighted_average_ingredient_cost();

REVOKE ALL ON FUNCTION public.apply_weighted_average_ingredient_cost()
FROM PUBLIC, anon, authenticated;

-- Repair existing ingredients from the actual purchase ledger. Reference values
-- remain untouched and are only used for ingredients with no received invoices.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT
      i.id,
      i.tenant_id,
      i.cost_per_base_unit AS old_cost,
      i.purchase_price,
      i.purchase_quantity,
      i.purchase_unit,
      i.base_unit,
      SUM(m.quantity) AS received_quantity,
      SUM(m.quantity * m.unit_cost) / NULLIF(SUM(m.quantity), 0) AS weighted_cost
    FROM public.ingredients i
    JOIN public.inventory_movements m
      ON m.tenant_id = i.tenant_id
     AND m.ingredient_id = i.id
     AND m.movement_type = 'purchase'
     AND m.quantity > 0
    JOIN public.purchases p
      ON p.id = m.reference_id
     AND p.tenant_id = m.tenant_id
     AND p.status = 'received'
    GROUP BY i.id, i.tenant_id, i.cost_per_base_unit,
             i.purchase_price, i.purchase_quantity, i.purchase_unit, i.base_unit
    HAVING SUM(m.quantity) > 0
  LOOP
    PERFORM set_config('cafeos.purchase_cost_write', 'on', true);
    UPDATE public.ingredients
    SET cost_per_base_unit = r.weighted_cost,
        has_received_purchase = true
    WHERE id = r.id AND tenant_id = r.tenant_id;
    PERFORM set_config('cafeos.purchase_cost_write', 'off', true);

    IF r.old_cost IS DISTINCT FROM r.weighted_cost THEN
      INSERT INTO public.ingredient_cost_history (
        tenant_id, ingredient_id,
        old_purchase_price, new_purchase_price,
        old_purchase_quantity, new_purchase_quantity,
        old_purchase_unit, new_purchase_unit,
        old_cost_per_base_unit, new_cost_per_base_unit, changed_by,
        source_type, purchase_unit_cost, received_quantity_base
      )
      VALUES (
        r.tenant_id, r.id,
        r.purchase_price, r.purchase_price,
        r.purchase_quantity, r.purchase_quantity,
        r.purchase_unit, r.base_unit,
        r.old_cost, r.weighted_cost, auth.uid(),
        'purchase_ledger_backfill',
        r.weighted_cost, r.received_quantity
      );
    END IF;
  END LOOP;
END;
$$;

-- Keep the reference estimate for ingredients that have never had an invoice.
UPDATE public.ingredients
SET has_received_purchase = false
WHERE NOT EXISTS (
  SELECT 1
  FROM public.inventory_movements m
  WHERE m.tenant_id = ingredients.tenant_id
    AND m.ingredient_id = ingredients.id
    AND m.movement_type = 'purchase'
    AND m.quantity > 0
);

-- The purchase-item trigger already derives subtotal from generated line totals;
-- assert that the final invoice total is always subtotal - discount + tax.
CREATE OR REPLACE FUNCTION public.purchase_invoice_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_items_subtotal numeric(14,2);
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

      SELECT COALESCE(SUM(CASE
        WHEN purchase_total > 0 OR line_total = 0 THEN purchase_total
        ELSE line_total
      END), 0)
        INTO v_items_subtotal
      FROM public.purchase_items
      WHERE purchase_id = OLD.id AND tenant_id = OLD.tenant_id;

      IF round(v_items_subtotal, 2) <> round(OLD.subtotal_amount, 2) THEN
        RAISE EXCEPTION 'إجمالي بنود الفاتورة لا يطابق المجموع الفرعي';
      END IF;

      IF round(OLD.subtotal_amount - OLD.discount_amount + OLD.tax_amount, 2)
         <> round(OLD.total_amount, 2) THEN
        RAISE EXCEPTION 'إجمالي الفاتورة لا يطابق البنود بعد الخصم والضريبة';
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



-- Monetary unit costs must retain enough precision for base units such as grams
-- and millilitres. Four decimals turns 62 EGP / 100,000 g (0.00062 EGP/g)
-- into 0.0006 and silently changes the line amount to 60 EGP.
-- Production already stores this column at numeric(20,8), and existing views
-- depend on its type. Only upgrade compact/test schemas that still use less
-- precision; never alter a production column that is already correct.
DO $ingredient_cost_precision$
DECLARE
  v_precision integer;
  v_scale integer;
BEGIN
  SELECT numeric_precision, numeric_scale
    INTO v_precision, v_scale
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'ingredients'
    AND column_name = 'cost_per_base_unit';

  IF v_precision IS DISTINCT FROM 20 OR v_scale IS DISTINCT FROM 8 THEN
    EXECUTE 'ALTER TABLE public.ingredients ALTER COLUMN cost_per_base_unit TYPE numeric(20,8) USING cost_per_base_unit::numeric(20,8)';
  END IF;
END;
$ingredient_cost_precision$;

-- line_total is a stored generated column depending on unit_cost; rebuild it
-- around the precision change so PostgreSQL can recompute it from exact values.
ALTER TABLE public.purchase_items DROP COLUMN line_total;
ALTER TABLE public.purchase_items
  ALTER COLUMN unit_cost TYPE numeric(20,8)
  USING unit_cost::numeric(20,8);
ALTER TABLE public.purchase_items
  ADD COLUMN line_total numeric(14,2)
  GENERATED ALWAYS AS (round(quantity * unit_cost, 2)) STORED;
ALTER TABLE public.inventory_movements
  ALTER COLUMN unit_cost TYPE numeric(20,8)
  USING unit_cost::numeric(20,8);
ALTER TABLE public.inventory_cost_layers
  ALTER COLUMN unit_cost TYPE numeric(20,8)
  USING unit_cost::numeric(20,8);
ALTER TABLE public.inventory_cost_allocations
  ALTER COLUMN unit_cost TYPE numeric(20,8)
  USING unit_cost::numeric(20,8);

DO $precision_optional_columns$
BEGIN
  IF to_regclass('public.order_items') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.order_items ALTER COLUMN unit_cost TYPE numeric(20,8) USING unit_cost::numeric(20,8)';
  END IF;
  IF to_regclass('public.supplier_return_items') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.supplier_return_items DROP COLUMN line_total';
    EXECUTE 'ALTER TABLE public.supplier_return_items ALTER COLUMN unit_cost TYPE numeric(20,8) USING unit_cost::numeric(20,8)';
    EXECUTE 'ALTER TABLE public.supplier_return_items ADD COLUMN line_total numeric(14,2) GENERATED ALWAYS AS (round(quantity * unit_cost, 2)) STORED';
  END IF;
  IF to_regclass('public.inventory_adjustment_requests') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.inventory_adjustment_requests ALTER COLUMN unit_cost TYPE numeric(20,8) USING unit_cost::numeric(20,8)';
  END IF;
  IF to_regclass('public.inventory_stocktake_items') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.inventory_stocktake_items ALTER COLUMN unit_cost TYPE numeric(20,8) USING unit_cost::numeric(20,8)';
  END IF;
  IF to_regclass('public.legacy_ingredients') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.legacy_ingredients ALTER COLUMN cost_per_unit TYPE numeric(20,8) USING cost_per_unit::numeric(20,8)';
  END IF;
END;
$precision_optional_columns$;

-- purchase_total is the exact amount entered on the invoice. Recover the
-- unrounded per-base-unit cost from it before rebuilding the stock cost ledger.
-- These are controlled migration-time repairs to immutable historical rows.
ALTER TABLE public.purchases DISABLE TRIGGER trg_purchase_invoice_guard;
DO $disable_purchase_status_guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.purchases'::regclass
      AND tgname = 'trg_purchase_status_guard'
      AND NOT tgisinternal
  ) THEN
    EXECUTE 'ALTER TABLE public.purchases DISABLE TRIGGER trg_purchase_status_guard';
  END IF;
END;
$disable_purchase_status_guard$;
ALTER TABLE public.purchase_items DISABLE TRIGGER trg_purchase_item_guard;
UPDATE public.purchase_items
SET unit_cost = round(purchase_total / NULLIF(quantity, 0), 8)
WHERE purchase_total > 0
  AND quantity > 0;
ALTER TABLE public.purchase_items ENABLE TRIGGER trg_purchase_item_guard;

-- Reconcile received purchase movements and FIFO layers with the exact invoice
-- unit price; existing allocations retain the exact layer cost they consumed.
UPDATE public.inventory_movements m
SET unit_cost = round(pi.purchase_total / NULLIF(pi.quantity, 0), 8)
FROM public.purchase_items pi
JOIN public.purchases p
  ON p.id = pi.purchase_id
 AND p.tenant_id = pi.tenant_id
WHERE m.reference_id = pi.purchase_id
  AND m.tenant_id = pi.tenant_id
  AND m.ingredient_id = pi.ingredient_id
  AND m.quantity = pi.quantity
  AND m.movement_type = 'purchase'
  AND p.status = 'received'
  AND pi.purchase_total > 0
  AND pi.quantity > 0;

UPDATE public.inventory_cost_layers l
SET unit_cost = m.unit_cost
FROM public.inventory_movements m
WHERE l.source_movement_id = m.id
  AND l.tenant_id = m.tenant_id
  AND l.ingredient_id = m.ingredient_id;

UPDATE public.inventory_cost_allocations a
SET unit_cost = l.unit_cost
FROM public.inventory_cost_layers l
WHERE a.cost_layer_id = l.id
  AND a.tenant_id = l.tenant_id
  AND a.ingredient_id = l.ingredient_id;

-- Keep historical invoice headers consistent with their exact item amounts.
UPDATE public.purchases p
SET subtotal_amount = totals.subtotal,
    total_amount = round(totals.subtotal - p.discount_amount + p.tax_amount, 2)
FROM (
  SELECT purchase_id, COALESCE(SUM(purchase_total), 0)::numeric(14,2) AS subtotal
  FROM public.purchase_items
  GROUP BY purchase_id
) totals
WHERE p.id = totals.purchase_id
  AND p.status <> 'cancelled';
ALTER TABLE public.purchases ENABLE TRIGGER trg_purchase_invoice_guard;
DO $enable_purchase_status_guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.purchases'::regclass
      AND tgname = 'trg_purchase_status_guard'
      AND NOT tgisinternal
  ) THEN
    EXECUTE 'ALTER TABLE public.purchases ENABLE TRIGGER trg_purchase_status_guard';
  END IF;
END;
$enable_purchase_status_guard$;

-- Rebuild weighted-average ingredient costs after restoring full invoice precision.
DO $precision_cost_backfill$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT i.id, i.tenant_id, i.cost_per_base_unit AS old_cost,
           SUM(m.quantity) AS received_quantity,
           SUM(m.quantity * m.unit_cost) / NULLIF(SUM(m.quantity), 0) AS weighted_cost
    FROM public.ingredients i
    JOIN public.inventory_movements m
      ON m.tenant_id = i.tenant_id
     AND m.ingredient_id = i.id
     AND m.movement_type = 'purchase'
     AND m.quantity > 0
    JOIN public.purchases p
      ON p.id = m.reference_id
     AND p.tenant_id = m.tenant_id
     AND p.status = 'received'
    GROUP BY i.id, i.tenant_id, i.cost_per_base_unit
    HAVING SUM(m.quantity) > 0
  LOOP
    PERFORM set_config('cafeos.purchase_cost_write', 'on', true);
    UPDATE public.ingredients
    SET cost_per_base_unit = r.weighted_cost,
        has_received_purchase = true
    WHERE id = r.id AND tenant_id = r.tenant_id;
    PERFORM set_config('cafeos.purchase_cost_write', 'off', true);

    IF r.old_cost IS DISTINCT FROM r.weighted_cost THEN
      INSERT INTO public.ingredient_cost_history (
        tenant_id, ingredient_id,
        old_purchase_price, new_purchase_price,
        old_purchase_quantity, new_purchase_quantity,
        old_purchase_unit, new_purchase_unit,
        old_cost_per_base_unit, new_cost_per_base_unit, changed_by,
        source_type, purchase_unit_cost, received_quantity_base
      )
      SELECT r.tenant_id, r.id,
             i.purchase_price, i.purchase_price,
             i.purchase_quantity, i.purchase_quantity,
             i.purchase_unit, i.base_unit,
             r.old_cost, r.weighted_cost, auth.uid(),
             'purchase_ledger_precision_backfill',
             r.weighted_cost, r.received_quantity
      FROM public.ingredients i
      WHERE i.id = r.id AND i.tenant_id = r.tenant_id;
    END IF;
  END LOOP;
END;
$precision_cost_backfill$;

-- FIFO consumption must not round the weighted issue cost back to four decimals.
CREATE OR REPLACE FUNCTION public.consume_inventory_cost_layers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_layer record;
  v_need numeric(14,3);
  v_take numeric(14,3);
  v_total_cost numeric := 0;
  v_total_quantity numeric := 0;
BEGIN
  IF NEW.quantity >= 0 THEN
    RETURN NEW;
  END IF;

  PERFORM 1
  FROM public.ingredients i
  WHERE i.id = NEW.ingredient_id
    AND i.tenant_id = NEW.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'المكوّن غير موجود';
  END IF;

  v_need := abs(NEW.quantity);

  FOR v_layer IN
    SELECT l.id, l.remaining_quantity, l.unit_cost
    FROM public.inventory_cost_layers l
    WHERE l.tenant_id = NEW.tenant_id
      AND l.ingredient_id = NEW.ingredient_id
      AND l.remaining_quantity > 0
    ORDER BY l.received_at, l.source_movement_id
    FOR UPDATE
  LOOP
    EXIT WHEN v_need <= 0;
    v_take := least(v_need, v_layer.remaining_quantity);

    INSERT INTO public.inventory_cost_allocations (
      tenant_id, branch_id, ingredient_id, movement_id,
      cost_layer_id, quantity, unit_cost
    )
    VALUES (
      NEW.tenant_id, NEW.branch_id, NEW.ingredient_id, NEW.id,
      v_layer.id, v_take, v_layer.unit_cost
    );

    UPDATE public.inventory_cost_layers
    SET remaining_quantity = remaining_quantity - v_take
    WHERE id = v_layer.id;

    v_total_cost := v_total_cost + (v_take * v_layer.unit_cost);
    v_total_quantity := v_total_quantity + v_take;
    v_need := v_need - v_take;
  END LOOP;

  IF v_need > 0 THEN
    RAISE EXCEPTION
      'طبقات تكلفة المخزون غير كافية للصنف %، الكمية الناقصة %',
      NEW.ingredient_id, v_need;
  END IF;

  IF v_total_quantity > 0 THEN
    UPDATE public.inventory_movements
    SET unit_cost = round(v_total_cost / v_total_quantity, 8)
    WHERE id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

