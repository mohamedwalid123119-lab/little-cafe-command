-- Per-order private instruction from cashier to barista.
-- Save this migration; do not apply to production without separate approval.

begin;

alter table public.orders
  add column if not exists barista_note text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_barista_note_length_check'
  ) then
    alter table public.orders
      add constraint orders_barista_note_length_check
      check (barista_note is null or char_length(barista_note) <= 500);
  end if;
end
$$;

create or replace function public.set_order_barista_note(
  _order uuid,
  _note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if _note is not null and char_length(_note) > 500 then
    raise exception 'تعليق الباريستا يتجاوز 500 حرف';
  end if;

  select o.*
  into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not public.can_write(v_order.tenant_id, 'pos') then
    raise exception 'ليس لديك صلاحية نقطة البيع';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not exists (
       select 1
       from public.memberships m
       where m.tenant_id = v_order.tenant_id
         and m.user_id = v_uid
         and m.is_active
         and m.role::text in ('owner', 'manager', 'cashier')
         and (
           m.role::text = 'owner'
           or m.branch_id is null
           or m.branch_id = v_order.branch_id
         )
     ) then
    raise exception 'ليس لديك صلاحية إضافة تعليق لهذا الطلب';
  end if;

  if v_order.status <> 'pending'
     or v_order.payment_status is distinct from 'unpaid'
     or v_order.barista_status not in ('not_sent', 'rejected') then
    raise exception 'لا يمكن تعديل تعليق الباريستا بعد إرسال الطلب أو قبوله أو دفعه';
  end if;

  update public.orders
  set
    barista_note = nullif(trim(coalesce(_note, '')), ''),
    updated_at = now()
  where id = _order
    and tenant_id = v_order.tenant_id;
end;
$function$;

revoke all on function public.set_order_barista_note(uuid, text)
  from public, anon;

grant execute on function public.set_order_barista_note(uuid, text)
  to authenticated;

commit;
