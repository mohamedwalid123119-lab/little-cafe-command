DO $audit$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN pg_tables p ON p.schemaname=c.table_schema AND p.tablename=c.table_name
    WHERE c.table_schema='public'
      AND c.column_name='tenant_id'
      AND c.table_name IN (
        'ingredient_cost_history','inventory_cost_allocations','inventory_cost_layers',
        'inventory_movements','memberships','order_items','product_modifiers',
        'purchase_items','recipe_cost_snapshots','recipe_items'
      )
      AND NOT EXISTS (
        SELECT 1 FROM information_schema.triggers t
        WHERE t.trigger_schema='public'
          AND t.event_object_table=c.table_name
          AND t.action_statement ILIKE '%audit_row%'
      )
  LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_row()',
      'trg_audit_' || r.table_name, r.table_name);
  END LOOP;
END;
$audit$;