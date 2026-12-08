-- Closing a shift through a guarded call, so a refused role is told why.
--
-- The table's update policy hides the row from a barista, so his close matched
-- nothing and the till showed no reason. This call checks the role first and
-- raises the message the owner asked for; the row is then closed under the same
-- guard trigger as before, which still fills in closed_by, closed_at and the
-- expected balance.
create or replace function public.close_cash_session(
  _session uuid,
  _closing_balance numeric,
  _notes text default null
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_session record;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select s.id, s.tenant_id, s.status into v_session
  from public.cash_sessions s
  where s.id = _session;

  if v_session.id is null then
    raise exception 'الوردية غير موجودة';
  end if;

  if not public.can_perform_action(v_session.tenant_id, 'close_shift') then
    raise exception 'هذا الإجراء متاح للمالك أو المدير أو الكاشير';
  end if;

  if v_session.status <> 'open' then
    raise exception 'الوردية مغلقة بالفعل';
  end if;

  update public.cash_sessions
  set status = 'closed',
      closing_balance = _closing_balance,
      notes = coalesce(_notes, notes)
  where id = _session;
end;
$function$;

revoke all on function public.close_cash_session(uuid, numeric, text) from public, anon;
grant execute on function public.close_cash_session(uuid, numeric, text) to authenticated;
