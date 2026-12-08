-- A receipt print record must be allowed the moment the order is paid.
--
-- Why this is needed: record_order_print refused a receipt unless the order was
-- already 'completed'. In this cafe the money is collected at the till while the
-- order is still pending and the barista prepares it afterwards, so every normal
-- paid order was refused a print record. The unprinted-invoice alert reads that
-- record, which meant it could never clear until the barista finished. Printing a
-- receipt needs a paid order that is not cancelled or refunded, and nothing more.

CREATE OR REPLACE FUNCTION public.record_order_print(_order uuid, _print_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_branch uuid;
  v_status text;
  v_payment_status text;
  v_barista_status text;
  v_order_number bigint;
  v_count integer;
begin
  if v_uid is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;
  if _print_kind is null or _print_kind not in ('receipt', 'barista_ticket') then
    raise exception 'نوع الطباعة غير صحيح';
  end if;
  select o.tenant_id,o.branch_id,o.status,o.payment_status,o.barista_status,o.order_number
  into v_tenant,v_branch,v_status,v_payment_status,v_barista_status,v_order_number
  from public.orders o where o.id = _order and o.deleted_at is null;
  if not found then raise exception 'الطلب غير موجود أو محذوف'; end if;
  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
       select 1 from public.memberships m
       where m.tenant_id=v_tenant and m.user_id=v_uid and m.is_active
         and ((_print_kind='receipt' and m.role::text in ('owner','manager','cashier'))
           or (_print_kind='barista_ticket' and m.role::text in ('owner','manager','cashier','barista')))
         and public.has_module(v_tenant,'pos')
         and (m.role::text='owner' or m.branch_id is null or m.branch_id=v_branch)
     ) then raise exception 'ليس لديك صلاحية طباعة مستندات هذا الطلب'; end if;
  if _print_kind='receipt' and (v_payment_status<>'paid' or v_status in ('cancelled','refunded')) then
    raise exception 'لا يمكن طباعة فاتورة تحصيل قبل إتمام الدفع';
  end if;
  if _print_kind='barista_ticket' and (v_status<>'pending' or v_barista_status not in ('sent','accepted')) then
    raise exception 'تذكرة التحضير متاحة للطلبات المرسلة للباريستا فقط';
  end if;
  insert into public.order_events(tenant_id,branch_id,order_id,actor_id,event_type,details)
  values(v_tenant,v_branch,_order,v_uid,'order_print_requested',
    jsonb_build_object('print_kind',_print_kind,'order_number',v_order_number));
  select count(*)::integer into v_count from public.order_events e
  where e.tenant_id=v_tenant and e.branch_id=v_branch and e.order_id=_order
    and e.event_type='order_print_requested' and e.details->>'print_kind'=_print_kind;
  return v_count;
end;
$function$;
