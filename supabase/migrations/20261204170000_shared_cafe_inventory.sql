-- CAFE OS: one shared inventory pool per cafe across all branches.
-- Branch IDs remain on ledger rows for audit attribution; balances and FIFO
-- consumption are tenant-wide so every branch draws from the same warehouse.

CREATE OR REPLACE VIEW public.v_ingredient_stock
WITH (security_invoker = true) AS
SELECT
  i.tenant_id,
  b.id AS branch_id,
  i.id AS ingredient_id,
  COALESCE(SUM(m.quantity), 0)::numeric(14,3) AS quantity,
  MAX(m.created_at) AS last_movement_at
FROM public.ingredients i
JOIN public.branches b
  ON b.tenant_id = i.tenant_id
LEFT JOIN public.inventory_movements m
  ON m.tenant_id = i.tenant_id
 AND m.ingredient_id = i.id
GROUP BY i.tenant_id, b.id, i.id;

GRANT SELECT ON public.v_ingredient_stock TO authenticated, service_role;

-- A sale from any branch consumes the same tenant-wide balance.
create or replace function public.prevent_negative_stock_before_sale()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_balance numeric(14,3);
  v_name text;
begin
  if new.movement_type <> 'sale' then
    return new;
  end if;

  -- Serialize sales consuming the same ingredient.
  perform 1
  from public.ingredients i
  where i.id = new.ingredient_id
    and i.tenant_id = new.tenant_id
  for update;

  if not found then
    raise exception 'المكوّن غير موجود';
  end if;

  -- Check the current stock after obtaining the lock.
  select
    coalesce(sum(m.quantity), 0),
    i.name
  into v_balance, v_name
  from public.inventory_movements m
  join public.ingredients i
    on i.id = m.ingredient_id
   and i.tenant_id = m.tenant_id
  where m.tenant_id = new.tenant_id
    and m.ingredient_id = new.ingredient_id
  group by i.name;

  if coalesce(v_balance, 0) + new.quantity < 0 then
    raise exception
      'مخزون غير كافٍ: % — الرصيد المتاح %',
      coalesce(v_name, new.ingredient_id::text),
      coalesce(v_balance, 0);
  end if;

  return new;
end;
$$;

-- FIFO batches are shared across branches. The original branch remains on
-- each batch and movement for traceability, but it no longer partitions stock.

