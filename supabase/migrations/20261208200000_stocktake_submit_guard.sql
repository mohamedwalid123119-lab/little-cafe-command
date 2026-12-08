-- Only the owner, a manager and the inventory keeper may submit a stocktake.
--
-- The submit call refused a barista and a cashier only because they cannot write
-- the inventory module, and it said so in a generic way. The owner asked for an
-- explicit rule and an explicit message, so the allowed roles are named in
-- action_permissions and the refusal names them.
insert into public.action_permissions (action, allowed_roles)
values ('submit_stocktake', array['owner', 'manager', 'inventory_manager'])
on conflict (action) do update set allowed_roles = excluded.allowed_roles;

create or replace function public.submit_inventory_stocktake(_stocktake uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
DECLARE
  v_take public.inventory_stocktakes%ROWTYPE;
BEGIN
  SELECT * INTO v_take
  FROM public.inventory_stocktakes
  WHERE id = _stocktake
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'عملية الجرد غير موجودة'; END IF;

  IF NOT public.can_perform_action(v_take.tenant_id, 'submit_stocktake') THEN
    RAISE EXCEPTION 'هذا الإجراء متاح للمالك أو المدير أو أمين المخازن';
  END IF;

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
$function$;
