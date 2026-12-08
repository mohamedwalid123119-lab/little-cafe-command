-- A barista who cannot close a shift must be told so.
--
-- The update policy already refuses a barista: the row is invisible to him, so his
-- close silently matched nothing and the till showed no reason. The guard now says
-- why, for a caller we can identify. Service-role and platform support sessions
-- have no JWT user and keep working as before.
create or replace function public.cash_session_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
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
