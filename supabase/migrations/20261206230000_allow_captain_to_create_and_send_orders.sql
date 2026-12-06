-- Captains may open orders and send them to the barista station.
-- Payment authority remains unchanged (captains are not added to pay_order).
begin;

do $migration$
declare
  v_signature regprocedure;
  v_def text;
  v_old text := 'm.role::text in (''owner'', ''manager'', ''cashier'')';
  v_new text := 'm.role::text in (''owner'', ''manager'', ''cashier'', ''captain'')';
  v_found boolean;
begin
  foreach v_signature in array array[
    'public.create_draft_order(uuid,uuid,jsonb,text,text,numeric,text)'::regprocedure,
    'public.send_order_to_barista(uuid)'::regprocedure
  ] loop
    select pg_get_functiondef(v_signature) into v_def;
    v_found := position(v_old in v_def) > 0;
    if not v_found then
      raise exception 'Captain permission patch could not safely locate expected membership role guard in %', v_signature;
    end if;
    v_def := replace(v_def, v_old, v_new);
    execute v_def;
  end loop;
end
$migration$;

commit;
