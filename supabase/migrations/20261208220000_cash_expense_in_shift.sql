-- A cash expense has to come out of the drawer that paid it.
--
-- Why this is needed: the shift's expected cash was built from cash sales plus
-- deposits minus withdrawals. An expense paid in cash during a shift never
-- touched the drawer at all, because expenses had no way to say which shift it
-- was paid from. The drawer therefore read higher than the notes actually in
-- it, and the cashier was held responsible for a gap that was really a
-- recorded expense. This adds that link and folds it into the expected
-- balance, so the shift closes on the truth.

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS cash_session_id uuid REFERENCES public.cash_sessions(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.expenses.cash_session_id IS
  'الوردية التي خرج منها هذا المصروف نقدًا. يُخصم من نقدية الدرج المتوقعة.';

CREATE INDEX IF NOT EXISTS expenses_cash_session_idx
  ON public.expenses (cash_session_id)
  WHERE cash_session_id IS NOT NULL;

-- The link must point at an open shift of the same branch, and an expense that
-- comes out of the drawer is cash by definition. An expense already attached to
-- a shift may still be edited after that shift closes; only moving it to a
-- different shift is refused.
CREATE OR REPLACE FUNCTION public.expense_cash_session_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tenant uuid;
  v_branch uuid;
  v_status text;
BEGIN
  IF NEW.cash_session_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.cash_session_id IS NOT DISTINCT FROM OLD.cash_session_id THEN
    RETURN NEW;
  END IF;

  SELECT s.tenant_id, s.branch_id, s.status
    INTO v_tenant, v_branch, v_status
  FROM public.cash_sessions s
  WHERE s.id = NEW.cash_session_id;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'الوردية المحددة غير موجودة';
  END IF;

  IF v_status <> 'open' THEN
    RAISE EXCEPTION 'لا يمكن ربط مصروف بوردرية مغلقة';
  END IF;

  IF v_tenant <> NEW.tenant_id OR v_branch <> NEW.branch_id THEN
    RAISE EXCEPTION 'المصروف والوردية من فرعين مختلفين';
  END IF;

  -- Money leaving the drawer is cash, whatever the form said.
  NEW.payment_method := 'cash';

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.expense_cash_session_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_expenses_cash_session_guard ON public.expenses;
CREATE TRIGGER trg_expenses_cash_session_guard
BEFORE INSERT OR UPDATE ON public.expenses
FOR EACH ROW EXECUTE FUNCTION public.expense_cash_session_guard();

-- Recompute from source records. Now also driven by expenses, and aware of a
-- row that moves between shifts or is deleted.
CREATE OR REPLACE FUNCTION public.refresh_cash_session_expected_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_session uuid;
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    IF TG_OP = 'DELETE' THEN
      v_session := OLD.cash_session_id;
    ELSE
      v_session := NEW.cash_session_id;
      IF TG_OP = 'UPDATE' AND OLD.cash_session_id IS DISTINCT FROM NEW.cash_session_id
         AND OLD.cash_session_id IS NOT NULL THEN
        UPDATE public.cash_sessions
        SET expected_balance = expected_balance
        WHERE id = OLD.cash_session_id AND status = 'open';
      END IF;
    END IF;
  ELSE
    v_session := NEW.cash_session_id;
  END IF;

  IF v_session IS NOT NULL THEN
    UPDATE public.cash_sessions
    SET expected_balance = expected_balance
    WHERE id = v_session AND status = 'open';
  END IF;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.refresh_cash_session_expected_balance() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_expenses_refresh_cash_expected ON public.expenses;
CREATE TRIGGER trg_expenses_refresh_cash_expected
AFTER INSERT OR DELETE OR UPDATE OF amount, cash_session_id, payment_method ON public.expenses
FOR EACH ROW EXECUTE FUNCTION public.refresh_cash_session_expected_balance();

-- Same guard as before, with cash expenses subtracted from the expected drawer.
CREATE OR REPLACE FUNCTION public.cash_session_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'الوردية مغلقة ولا يمكن تعديلها';
  END IF;

  IF NEW.status = 'closed' AND auth.uid() IS NOT NULL
     AND NOT public.can_perform_action(OLD.tenant_id, 'close_shift') THEN
    RAISE EXCEPTION 'هذا الإجراء متاح للمالك أو المدير أو الكاشير';
  END IF;

  NEW.tenant_id := OLD.tenant_id;
  NEW.branch_id := OLD.branch_id;
  NEW.opened_by := OLD.opened_by;
  NEW.opened_at := OLD.opened_at;
  NEW.opening_balance := OLD.opening_balance;

  NEW.expected_balance :=
    OLD.opening_balance
    + COALESCE((
        SELECT sum(o.total)
        FROM public.orders o
        WHERE o.cash_session_id = OLD.id
          AND o.tenant_id = OLD.tenant_id
          AND o.branch_id = OLD.branch_id
          AND (o.payment_status = 'paid' OR (o.status = 'completed' AND o.payment_status IS NULL))
          AND o.status NOT IN ('cancelled', 'refunded')
          AND o.payment_method = 'cash'
          AND o.deleted_at IS NULL
      ), 0)
    - COALESCE((
        SELECT sum(o.total)
        FROM public.orders o
        WHERE o.cash_session_id = OLD.id
          AND o.tenant_id = OLD.tenant_id
          AND o.branch_id = OLD.branch_id
          AND (o.payment_status = 'refunded' OR o.status = 'refunded')
          AND o.payment_method = 'cash'
          AND o.deleted_at IS NULL
      ), 0)
    + COALESCE((
        SELECT sum(cm.amount)
        FROM public.cash_movements cm
        WHERE cm.cash_session_id = OLD.id
          AND cm.tenant_id = OLD.tenant_id
          AND cm.branch_id = OLD.branch_id
          AND cm.movement_type = 'deposit'
      ), 0)
    - COALESCE((
        SELECT sum(cm.amount)
        FROM public.cash_movements cm
        WHERE cm.cash_session_id = OLD.id
          AND cm.tenant_id = OLD.tenant_id
          AND cm.branch_id = OLD.branch_id
          AND cm.movement_type = 'withdrawal'
      ), 0)
    - COALESCE((
        SELECT sum(e.amount)
        FROM public.expenses e
        WHERE e.cash_session_id = OLD.id
          AND e.tenant_id = OLD.tenant_id
          AND e.branch_id = OLD.branch_id
      ), 0);

  IF NEW.status = 'closed' THEN
    IF NEW.closing_balance IS NULL OR NEW.closing_balance < 0 THEN
      RAISE EXCEPTION 'يجب إدخال رصيد إغلاق صحيح';
    END IF;
    NEW.closed_by := auth.uid();
    NEW.closed_at := now();
  ELSE
    NEW.closing_balance := NULL;
    NEW.closed_by := NULL;
    NEW.closed_at := NULL;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.cash_session_guard() FROM PUBLIC, anon, authenticated;
