-- Keep operational support consistent with the barista order-response authorization.
-- A valid tenant-scoped operational support session is itself the platform-admin
-- authorization path; normal baristas must still pass has_module().
CREATE OR REPLACE FUNCTION public.respond_to_barista_order(
  _order uuid,
  _decision text,
  _reason text DEFAULT NULL::text
)
RETURNS void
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
  v_reason text := nullif(trim(coalesce(_reason, '')), '');
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if _decision not in ('accepted', 'rejected') then
    raise exception 'قرار غير صحيح';
  end if;

  if _decision = 'rejected'
     and (v_reason is null or char_length(v_reason) > 500) then
    raise exception 'اكتب سبب الرفض بحد أقصى 500 حرف';
  end if;

  select
    o.tenant_id,
    o.branch_id,
    o.status,
    o.payment_status,
    o.barista_status
  into
    v_tenant,
    v_branch,
    v_status,
    v_payment_status,
    v_barista_status
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not exists (
    select 1
    from public.memberships m
    where m.tenant_id = v_tenant
      and m.user_id = v_uid
      and m.is_active
      and m.role::text = 'barista'
      and (
        m.branch_id is null
        or m.branch_id = v_branch
      )
  ) then
    raise exception 'ليس لديك صلاحية التعامل مع هذا الطلب';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.has_module(v_tenant, 'pos') then
    raise exception 'وحدة نقطة البيع غير متاحة لحسابك';
  end if;

  if v_status <> 'pending'
     or v_payment_status <> 'unpaid'
     or v_barista_status <> 'sent' then
    raise exception 'الطلب لم يعد متاحاً للاستجابة';
  end if;

  update public.orders
  set
    barista_status = _decision,
    barista_rejection_reason =
      case when _decision = 'rejected' then v_reason else null end,
    barista_responded_at = now(),
    updated_at = now()
  where id = _order;
end;
$function$;
