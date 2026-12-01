CREATE OR REPLACE FUNCTION public.capture_order_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order_id uuid;
  v_tenant_id uuid;
  v_branch_id uuid;
  v_event_type text;
  v_details jsonb := '{}'::jsonb;
BEGIN
  IF tg_table_name = 'orders' THEN
    v_order_id := coalesce(new.id, old.id);
    v_tenant_id := coalesce(new.tenant_id, old.tenant_id);
    v_branch_id := coalesce(new.branch_id, old.branch_id);

    IF tg_op = 'DELETE' THEN
      v_event_type := 'order_deleted';
      v_details := jsonb_build_object(
        'order_number', old.order_number,
        'order_type', old.order_type,
        'status', old.status,
        'payment_status', old.payment_status,
        'total', old.total,
        'table_label', old.table_label,
        'deleted_snapshot', to_jsonb(old)
      );
    ELSIF tg_op = 'INSERT' THEN
      v_event_type := 'order_created';
      v_details := jsonb_build_object(
        'order_number', new.order_number,
        'order_type', new.order_type,
        'status', new.status,
        'total', new.total,
        'table_label', new.table_label
      );
    ELSIF old.deleted_at IS NULL AND new.deleted_at IS NOT NULL THEN
      v_event_type := 'order_soft_deleted';
      v_details := jsonb_build_object(
        'order_number', new.order_number,
        'deleted_by', new.deleted_by,
        'deleted_at', new.deleted_at,
        'previous_status', old.status,
        'current_status', new.status,
        'payment_status', new.payment_status,
        'total', new.total,
        'reason_and_notes', new.notes
      );
    ELSIF old.deleted_at IS NOT NULL AND new.deleted_at IS NULL THEN
      v_event_type := 'order_restored';
      v_details := jsonb_build_object(
        'order_number', new.order_number,
        'restored_by', auth.uid(),
        'restored_at', now(),
        'previous_status', old.status,
        'current_status', new.status,
        'payment_status', new.payment_status,
        'total', new.total
      );
    ELSE
      v_event_type := 'order_updated';
      v_details := jsonb_build_object(
        'old_status', old.status,
        'new_status', new.status,
        'old_total', old.total,
        'new_total', new.total,
        'old_discount', old.discount,
        'new_discount', new.discount,
        'old_payment_method', old.payment_method,
        'new_payment_method', new.payment_method,
        'old_payment_status', old.payment_status,
        'new_payment_status', new.payment_status,
        'old_table_label', old.table_label,
        'new_table_label', new.table_label,
        'old_barista_status', old.barista_status,
        'new_barista_status', new.barista_status,
        'deleted_at', new.deleted_at
      );
    END IF;
  ELSIF tg_table_name = 'order_items' THEN
    IF tg_op = 'DELETE' THEN
      v_order_id := old.order_id;
    ELSE
      v_order_id := new.order_id;
    END IF;

    SELECT o.tenant_id, o.branch_id
      INTO v_tenant_id, v_branch_id
    FROM public.orders o
    WHERE o.id = v_order_id;

    IF v_tenant_id IS NULL OR v_branch_id IS NULL THEN
      RETURN NULL;
    END IF;

    IF tg_op = 'INSERT' THEN
      v_event_type := 'item_added';
      v_details := jsonb_build_object(
        'product_name', new.product_name,
        'quantity', new.quantity,
        'unit_price', new.unit_price,
        'notes', new.notes
      );
    ELSIF tg_op = 'UPDATE' THEN
      v_event_type := 'item_updated';
      v_details := jsonb_build_object(
        'old_product_name', old.product_name,
        'new_product_name', new.product_name,
        'old_quantity', old.quantity,
        'new_quantity', new.quantity,
        'old_unit_price', old.unit_price,
        'new_unit_price', new.unit_price,
        'old_notes', old.notes,
        'new_notes', new.notes
      );
    ELSE
      v_event_type := 'item_removed';
      v_details := jsonb_build_object(
        'product_name', old.product_name,
        'quantity', old.quantity,
        'unit_price', old.unit_price,
        'notes', old.notes
      );
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  IF v_order_id IS NOT NULL AND v_tenant_id IS NOT NULL AND v_branch_id IS NOT NULL THEN
    INSERT INTO public.order_events (
      tenant_id, branch_id, order_id, actor_id, event_type, details
    ) VALUES (
      v_tenant_id, v_branch_id, v_order_id, auth.uid(), v_event_type, v_details
    );
  END IF;

  IF tg_op = 'DELETE' THEN
    RETURN old;
  END IF;
  RETURN new;
END;
$function$;
