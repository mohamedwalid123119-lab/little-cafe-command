-- Every bill of a shift, itemized the way a customer receipt is.
--
-- The close of a shift prints two sheets; this one is asked for, because a busy
-- shift runs metres of paper. It still has to work days later on a device that
-- never held the shift, so the bills come from the shift's own rows on the
-- server rather than from the list the till happens to be holding.
--
-- One call returns the shift's header and every bill in it with its lines:
-- number, table, when it was rung up, how it was paid, its money and who took
-- it. Cancelled and voided bills are left out, the same way the close report
-- leaves them out of its sales; a bill that was never collected is still listed,
-- marked uncollected, because the sheet is the record of the shift.

create or replace function public.shift_bills(_session uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_session public.cash_sessions%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select * into v_session
  from public.cash_sessions s
  where s.id = _session;

  if not found then
    raise exception 'الوردية غير موجودة';
  end if;

  if not public.platform_admin_has_operational_support_session(v_session.tenant_id)
     and not public.has_module(v_session.tenant_id, 'pos')
     and not public.has_module(v_session.tenant_id, 'reports') then
    raise exception 'ليس لديك صلاحية قراءة هذه الوردية';
  end if;

  with bills as (
    select o.*
    from public.orders o
    where o.cash_session_id = v_session.id
      and o.tenant_id = v_session.tenant_id
      and o.deleted_at is null
      and o.status not in ('cancelled', 'voided')
      and coalesce(o.online_order_status, '') <> 'cancelled'
  )
  select jsonb_build_object(
    'session', jsonb_build_object(
      'id', v_session.id,
      'branch_id', v_session.branch_id,
      'status', v_session.status,
      'opened_at', v_session.opened_at,
      'closed_at', v_session.closed_at
    ),
    'bills', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'order_number', b.order_number,
          'table_label', b.table_label,
          'order_type', b.order_type,
          'created_at', b.created_at,
          'paid_at', b.paid_at,
          'payment_method', b.payment_method,
          'payment_status', b.payment_status,
          'status', b.status,
          'subtotal', b.subtotal,
          'discount', b.discount,
          'tax', b.tax,
          'service', b.service,
          'total', b.total,
          'refunded_amount', b.refunded_amount,
          'cashier', case
            when b.created_by is null then 'غير مسجل'
            else coalesce(
              nullif(btrim(pr.full_name), ''),
              nullif(btrim(pr.phone), ''),
              (
                select case m.role
                         when 'owner' then 'المالك'
                         when 'manager' then 'المدير'
                         when 'cashier' then 'الكاشير'
                         when 'captain' then 'الكابتن'
                         when 'barista' then 'الباريستا'
                         when 'shisha' then 'صنايعي الشيشة'
                         when 'inventory_manager' then 'مسؤول المخزون'
                         else coalesce(m.role::text, 'مستخدم غير معروف')
                       end
                from public.memberships m
                where m.user_id = b.created_by
                  and m.tenant_id = v_session.tenant_id
                order by m.created_at
                limit 1
              ),
              'مستخدم غير معروف'
            )
          end,
          'items', coalesce((
            select jsonb_agg(jsonb_build_object(
              'name', oi.product_name,
              'quantity', oi.quantity,
              'unit_price', oi.unit_price,
              'line_total', oi.line_total,
              'notes', oi.notes
            ) order by oi.round_no, oi.created_at, oi.product_name)
            from public.order_items oi
            where oi.order_id = b.id
              and oi.tenant_id = b.tenant_id
          ), '[]'::jsonb)
        )
        order by b.order_number
      )
      from bills b
      left join public.profiles pr on pr.id = b.created_by
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$function$;

revoke all on function public.shift_bills(uuid) from public, anon;
grant execute on function public.shift_bills(uuid) to authenticated, service_role;
