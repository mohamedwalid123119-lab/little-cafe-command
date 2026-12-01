-- Add leading-column indexes for foreign keys flagged by the staging advisor.
-- Only creates an index when no valid index already covers the FK columns in order.
DO $$
DECLARE
  r record;
  v_cols text;
  v_index text;
BEGIN
  FOR r IN
    SELECT c.oid AS relid, n.nspname, c.relname, con.conname, con.conkey
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE con.contype = 'f'
      AND n.nspname = 'public'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_index i
        WHERE i.indrelid = con.conrelid
          AND i.indisvalid
          AND i.indisready
          AND i.indnkeyatts >= cardinality(con.conkey)
          AND ARRAY(
            SELECT i.indkey[s]
            FROM generate_series(0, cardinality(con.conkey) - 1) s
            ORDER BY s
          ) = con.conkey
      )
  LOOP
    SELECT string_agg(format('%I', a.attname), ', ' ORDER BY k.ord)
      INTO v_cols
    FROM unnest(r.conkey) WITH ORDINALITY k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = r.relid AND a.attnum = k.attnum;

    v_index := left(
      'idx_fk_' || r.relname || '_' || regexp_replace(r.conname, '[^a-zA-Z0-9_]', '_', 'g'),
      60
    );

    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON %I.%I (%s)',
      v_index, r.nspname, r.relname, v_cols
    );
  END LOOP;
END
$$;