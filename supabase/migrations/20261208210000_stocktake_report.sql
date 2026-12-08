-- A report for every submitted stocktake, sent to the bound Telegram chat.
--
-- Same pipeline as the shift close: submitting writes one queued row with that
-- stocktake's own figures, and the Worker's tick sends it through the guarded
-- call. The value of the variance is the counted difference times the unit cost
-- recorded on the line, so the owner sees what the gap is worth, not only how many
-- items moved.
create or replace function public.submit_inventory_stocktake(_stocktake uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
DECLARE
  v_take public.inventory_stocktakes%ROWTYPE;
  v_settings record;
  v_items int;
  v_variance_items int;
  v_expected_value numeric;
  v_counted_value numeric;
  v_variance_value numeric;
  v_branch text;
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

  select s.telegram_chat_id, s.enabled, s.channel
    into v_settings
  from public.tenant_report_settings s
  where s.tenant_id = v_take.tenant_id;

  if v_settings.telegram_chat_id is null
     or not coalesce(v_settings.enabled, false)
     or coalesce(v_settings.channel, '') not in ('telegram', 'both') then
    return;
  end if;

  select count(*),
         count(*) filter (where coalesce(i.variance, 0) <> 0),
         coalesce(sum(coalesce(i.expected_quantity, 0) * coalesce(i.unit_cost, 0)), 0),
         coalesce(sum(coalesce(i.counted_quantity, 0) * coalesce(i.unit_cost, 0)), 0),
         coalesce(sum(coalesce(i.variance, 0) * coalesce(i.unit_cost, 0)), 0)
    into v_items, v_variance_items, v_expected_value, v_counted_value, v_variance_value
  from public.inventory_stocktake_items i
  where i.stocktake_id = _stocktake;

  select b.name into v_branch from public.branches b where b.id = v_take.branch_id;

  insert into public.telegram_outbox (tenant_id, kind, payload)
  values (v_take.tenant_id, 'stocktake', jsonb_build_object(
    'stocktake_id', v_take.id,
    'branch_name', coalesce(v_branch, ''),
    'submitted_at', now(),
    'items_count', v_items,
    'variance_items', v_variance_items,
    'expected_value', v_expected_value,
    'counted_value', v_counted_value,
    'variance_value', v_variance_value
  ));
END;
$function$;
