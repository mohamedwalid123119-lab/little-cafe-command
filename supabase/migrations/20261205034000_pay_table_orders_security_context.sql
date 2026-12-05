-- The table settlement RPC performs an explicit row lock on orders.
-- Run it as its owner after validating the caller's tenant, role and POS access.
-- Keep an empty search_path; all object references in the function are qualified.
begin;

alter function public.pay_table_orders(uuid, uuid, text, uuid[], text)
  security definer;

commit;
