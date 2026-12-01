-- Cash drawer ledger: immutable deposits/withdrawals tied to one open shift.
-- All writes are tenant/branch scoped and recorded with an actor and reason.

CREATE TABLE public.cash_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  cash_session_id uuid NOT NULL REFERENCES public.cash_sessions(id) ON DELETE RESTRICT,
  movement_type text NOT NULL CHECK (movement_type IN ('withdrawal', 'deposit')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cash_movements_branch_tenant_fkey
    FOREIGN KEY (branch_id, tenant_id)
    REFERENCES public.branches(id, tenant_id) ON DELETE CASCADE
);

CREATE INDEX cash_movements_session_created_idx
  ON public.cash_movements (cash_session_id, created_at DESC);
CREATE INDEX cash_movements_tenant_branch_idx
  ON public.cash_movements (tenant_id, branch_id, created_at DESC);

ALTER TABLE public.cash_movements ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.cash_movements TO authenticated;
REVOKE ALL ON public.cash_movements FROM anon, PUBLIC;

CREATE POLICY cash_movements_read_scoped
ON public.cash_movements FOR SELECT TO authenticated
USING (
  (has_module(tenant_id, 'pos') OR has_module(tenant_id, 'reports'))
  AND EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.tenant_id = cash_movements.tenant_id
      AND m.user_id = (SELECT auth.uid())
      AND m.is_active
      AND (
        m.role = 'owner'
        OR m.branch_id IS NULL
        OR m.branch_id = cash_movements.branch_id
      )
  )
);

CREATE POLICY cash_movements_insert_scoped
ON public.cash_movements FOR INSERT TO authenticated
WITH CHECK (
  can_write(tenant_id, 'pos')
  AND created_by = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.tenant_id = cash_movements.tenant_id
      AND m.user_id = (SELECT auth.uid())
      AND m.is_active
      AND m.role IN ('owner', 'manager', 'cashier')
      AND (m.role = 'owner' OR m.branch_id IS NULL OR m.branch_id = cash_movements.branch_id)
  )
  AND EXISTS (
    SELECT 1 FROM public.cash_sessions s
    WHERE s.id = cash_movements.cash_session_id
      AND s.tenant_id = cash_movements.tenant_id
      AND s.branch_id = cash_movements.branch_id
      AND s.status = 'open'
  )
);

CREATE POLICY cash_movements_platform_support_read
ON public.cash_movements FOR SELECT TO authenticated
USING (platform_admin_has_operational_support_session(tenant_id));

CREATE POLICY cash_movements_platform_support_insert
ON public.cash_movements FOR INSERT TO authenticated
WITH CHECK (
  platform_admin_has_operational_support_session(tenant_id)
  AND created_by = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.cash_sessions s
    WHERE s.id = cash_movements.cash_session_id
      AND s.tenant_id = cash_movements.tenant_id
      AND s.branch_id = cash_movements.branch_id
      AND s.status = 'open'
  )
);

CREATE TRIGGER trg_audit_cash_movements
AFTER INSERT ON public.cash_movements
FOR EACH ROW EXECUTE FUNCTION public.audit_row();

-- Keep expected drawer cash current while the shift is open and calculate the
-- final expected amount at close: opening + cash sales + deposits - withdrawals.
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
          AND o.status = 'completed'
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

-- Touching expected_balance invokes cash_session_guard, which recomputes from
-- source records instead of trusting client-supplied totals.
CREATE OR REPLACE FUNCTION public.refresh_cash_session_expected_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_session uuid;
BEGIN
  IF TG_TABLE_NAME = 'cash_movements' THEN
    v_session := NEW.cash_session_id;
  ELSE
    v_session := NEW.cash_session_id;
  END IF;

  IF v_session IS NOT NULL THEN
    UPDATE public.cash_sessions
    SET expected_balance = expected_balance
    WHERE id = v_session AND status = 'open';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.refresh_cash_session_expected_balance() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_cash_movements_refresh_expected
AFTER INSERT ON public.cash_movements
FOR EACH ROW EXECUTE FUNCTION public.refresh_cash_session_expected_balance();

CREATE TRIGGER trg_orders_refresh_cash_expected
AFTER INSERT OR UPDATE OF status, payment_method, cash_session_id, total
ON public.orders
FOR EACH ROW
WHEN (NEW.cash_session_id IS NOT NULL)
EXECUTE FUNCTION public.refresh_cash_session_expected_balance();
