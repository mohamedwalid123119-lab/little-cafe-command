CREATE OR REPLACE FUNCTION public.role_default_modules(_role public.tenant_role)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $function$
 SELECT CASE _role
 WHEN 'owner' THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','purchasing','suppliers','expenses','reports','employees','settings']
 WHEN 'manager' THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','purchasing','suppliers','expenses','reports']
 WHEN 'cashier' THEN ARRAY['pos'] WHEN 'barista' THEN ARRAY['pos'] WHEN 'captain' THEN ARRAY['pos']
 WHEN 'inventory_manager' THEN ARRAY['dashboard','inventory','purchasing','suppliers'] END
$function$;
