-- The barista station is the POS workspace for the barista role.
do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.has_module(uuid,text)'::regprocedure);
  v_old := 'm.role = ''owner''
        OR _module = ANY (coalesce(m.modules, public.role_default_modules(m.role)))';
  v_new := 'm.role = ''owner''
        OR (m.role = ''barista'' AND _module = ''pos'')
        OR _module = ANY (coalesce(m.modules, public.role_default_modules(m.role)))';
  if position(v_old in v_def) = 0 then
    raise exception 'Expected has_module role predicate was not found; migration stopped safely';
  end if;
  execute replace(v_def, v_old, v_new);
end
$migration$;
