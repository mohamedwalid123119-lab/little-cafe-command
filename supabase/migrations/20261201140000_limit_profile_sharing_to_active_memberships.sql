-- Profile visibility should include only active teammates in a shared tenant.
-- Use a fixed empty search_path and fully-qualified references in this definer helper.
CREATE OR REPLACE FUNCTION public.shares_tenant_with(_other uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.memberships a
    join public.memberships b
      on a.tenant_id = b.tenant_id
    where a.user_id = auth.uid()
      and a.is_active
      and b.user_id = _other
      and b.is_active
  )
$function$;
