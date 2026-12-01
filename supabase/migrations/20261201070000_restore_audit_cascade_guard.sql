-- Preserve the production cascade guard in audit_row().
-- A branch may be deleted by ON DELETE CASCADE after its tenant is gone.
-- Do not insert an audit row with a dangling tenant reference.
CREATE OR REPLACE FUNCTION public.audit_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_new jsonb := CASE WHEN tg_op = 'DELETE' THEN NULL ELSE to_jsonb(new) END;
  v_old jsonb := CASE WHEN tg_op = 'INSERT' THEN NULL ELSE to_jsonb(old) END;
  v_row jsonb := coalesce(v_new, v_old);
  v_tenant uuid;
  v_details jsonb := '{}'::jsonb;
BEGIN
  v_tenant := CASE
    WHEN tg_table_name = 'tenants' THEN (v_row->>'id')::uuid
    ELSE (v_row->>'tenant_id')::uuid
  END;

  IF v_tenant IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = v_tenant) THEN
    RETURN NULL;
  END IF;

  IF tg_op = 'UPDATE' THEN
    SELECT coalesce(
      jsonb_object_agg(n.key, jsonb_build_object('from', v_old->n.key, 'to', n.value)),
      '{}'::jsonb
    )
    INTO v_details
    FROM jsonb_each(v_new) n
    WHERE n.key NOT IN ('updated_at')
      AND (v_old->n.key) IS DISTINCT FROM n.value;

    IF v_details = '{}'::jsonb THEN
      RETURN NULL;
    END IF;
  END IF;

  INSERT INTO public.audit_logs
    (tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  VALUES
    (v_tenant, auth.uid(), lower(tg_op), tg_table_name,
     (v_row->>'id')::uuid, v_row->>'name', v_details);

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.audit_row() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_row() TO postgres, service_role;
