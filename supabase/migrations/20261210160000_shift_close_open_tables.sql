-- A shift must not close over a table that is still open.
--
-- A table is not a row anywhere: it is a dine-in order that is still pending and
-- unpaid. Nothing looked at those at close time, so a table left open stayed open
-- for ever, turned up again in every later shift, and its drawer was already shut.
-- Worse, once that shift closed the table could not be cleared at all: pay_order
-- refuses an order whose session is not open, and soft_delete_order refuses an
-- order attached to a closed session, so the ticket was stranded.
--
-- This migration makes the close refuse and hand back the list, and gives the
-- cashier three ways out per table: settle it, void it, or carry it.

-- 1. One physical table, one label. A cashier types "٦" on one device and "6" on
-- another, and the till showed the same table twice.
create or replace function public.normalize_table_label(_label text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select nullif(
    btrim(
      regexp_replace(
        translate(
          lower(coalesce(_label, '')),
          '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
          '01234567890123456789'
        ),
        '\s+', ' ', 'g'
      )
    ),
    ''
  );
$function$;

revoke all on function public.normalize_table_label(text) from public, anon;
grant execute on function public.normalize_table_label(text) to authenticated;

-- 2. The open tables of a shift, including the ones left over from earlier shifts.
create or replace function public.open_shift_tables(_session uuid)
returns table (
  table_key text,
  table_label text,
  order_id uuid,
  order_number bigint,
  amount numeric,
  opened_at timestamptz,
  age_minutes integer,
  order_session uuid,
  from_previous_shift boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_tenant uuid;
  v_branch uuid;
begin
  select s.tenant_id, s.branch_id into v_tenant, v_branch
  from public.cash_sessions s
  where s.id = _session;

  if v_tenant is null then
    raise exception 'الوردية غير موجودة';
  end if;

  if auth.uid() is not null
     and not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.can_write(v_tenant, 'pos') then
    raise exception 'ليس لديك صلاحية نقطة البيع';
  end if;

  return query
  select
    public.normalize_table_label(o.table_label) as table_key,
    btrim(o.table_label) as table_label,
    o.id,
    o.order_number,
    o.total,
    o.created_at,
    greatest(0, (extract(epoch from (now() - o.created_at)) / 60))::integer,
    o.cash_session_id,
    (o.cash_session_id is distinct from _session)
  from public.orders o
  where o.tenant_id = v_tenant
    and o.branch_id = v_branch
    and o.order_type = 'dine_in'
    and o.status in ('draft', 'pending')
    and o.payment_status = 'unpaid'
    and o.deleted_at is null
    -- A QR order the cashier cancelled is not a table. Read through to_jsonb so
    -- the check still holds on a schema built before that column existed.
    and coalesce(to_jsonb(o) ->> 'online_order_status', '') <> 'cancelled'
  order by o.created_at;
end;
$function$;

revoke all on function public.open_shift_tables(uuid) from public, anon;
grant execute on function public.open_shift_tables(uuid) to authenticated;

-- 3. Closing a shift refuses while any table is open, and says which.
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
  v_count integer := 0;
  v_previous integer := 0;
  v_tables jsonb := '[]'::jsonb;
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

  select
    count(*),
    count(*) filter (where t.from_previous_shift),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'table_label', t.table_label,
          'order_id', t.order_id,
          'order_number', t.order_number,
          'amount', t.amount,
          'opened_at', t.opened_at,
          'age_minutes', t.age_minutes,
          'previous_shift', t.from_previous_shift
        )
        order by t.opened_at
      ),
      '[]'::jsonb
    )
  into v_count, v_previous, v_tables
  from public.open_shift_tables(_session) t;

  if v_count > 0 then
    raise exception 'فيه % طاولة لسه مفتوحة ومحتاجة تتقفل الأول (حصّل، ألغي، أو خليها تكمل على الوردية الجاية). منها % من ورديات سابقة.',
      v_count, v_previous
      using detail = jsonb_build_object(
        'code', 'open_tables',
        'count', v_count,
        'previous_shift_count', v_previous,
        'tables', v_tables
      )::text,
      hint = 'استخدم open_shift_tables للحصول على القائمة، وبعدها settle_open_table أو void_open_table أو carry_open_table لكل طاولة.';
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

-- 4. Collect a table that was left behind. The money belongs to the shift that
-- collects it, so the order is re-stamped to the caller's open session first.
-- Without the re-stamp the cash lands against the old, closed session and the
-- new drawer shows a surplus that nobody can explain.
create or replace function public.settle_open_table(
  _order uuid,
  _payment_method text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_session uuid;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select o.* into v_order from public.orders o where o.id = _order for update;
  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if v_order.deleted_at is not null then
    raise exception 'الطلب محذوف';
  end if;

  if v_order.status not in ('draft', 'pending') or v_order.payment_status is distinct from 'unpaid' then
    raise exception 'الطلب مش مفتوح للتحصيل';
  end if;

  select s.id into v_session
  from public.cash_sessions s
  where s.tenant_id = v_order.tenant_id
    and s.branch_id = v_order.branch_id
    and s.status = 'open'
  order by s.opened_at desc
  limit 1;

  if v_session is null then
    raise exception 'مفيش وردية مفتوحة تحصّل عليها؛ افتح وردية الأول';
  end if;

  if v_order.cash_session_id is distinct from v_session then
    update public.orders
    set cash_session_id = v_session, updated_at = now()
    where id = _order and tenant_id = v_order.tenant_id;

    insert into public.order_events (tenant_id, branch_id, order_id, actor_id, event_type, details)
    values (
      v_order.tenant_id, v_order.branch_id, _order, v_uid, 'order_settled_on_open_shift',
      jsonb_build_object('from_session', v_order.cash_session_id, 'to_session', v_session, 'table_label', v_order.table_label)
    );
  end if;

  perform public.pay_order(_order, _payment_method);
end;
$function$;

revoke all on function public.settle_open_table(uuid, text) from public, anon;
grant execute on function public.settle_open_table(uuid, text) to authenticated;

-- 5. Void a table that will never be paid. It stays in the record as cancelled,
-- with the reason, so the owner can see what was written off and why. No money
-- and no stock move: an unpaid table has neither.
create or replace function public.void_open_table(
  _order uuid,
  _reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_support boolean;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if _reason is null or char_length(btrim(_reason)) < 3 or char_length(_reason) > 500 then
    raise exception 'اكتب سبب الإلغاء من 3 إلى 500 حرف';
  end if;

  select o.* into v_order from public.orders o where o.id = _order for update;
  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if v_order.deleted_at is not null then
    raise exception 'الطلب محذوف';
  end if;

  if v_order.payment_status = 'paid' then
    raise exception 'الفاتورة مدفوعة؛ استخدم الاسترجاع بدل الإلغاء';
  end if;

  if v_order.status not in ('draft', 'pending') then
    raise exception 'الطلب مش مفتوح';
  end if;

  v_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);

  if not v_support and (
    not public.can_write(v_order.tenant_id, 'pos')
    or not exists (
      select 1 from public.memberships m
      where m.tenant_id = v_order.tenant_id
        and m.user_id = v_uid
        and m.is_active
        and m.role::text in ('owner', 'manager', 'cashier')
        and (m.role::text = 'owner' or m.branch_id is null or m.branch_id = v_order.branch_id)
    )
  ) then
    raise exception 'ليس لديك صلاحية إلغاء هذه الطاولة';
  end if;

  update public.orders
  set status = 'cancelled',
      notes = left(concat_ws(' | ', notes, 'إلغاء طاولة: ' || btrim(_reason)), 500),
      updated_at = now()
  where id = _order and tenant_id = v_order.tenant_id;

  insert into public.order_events (tenant_id, branch_id, order_id, actor_id, event_type, details)
  values (
    v_order.tenant_id, v_order.branch_id, _order, v_uid, 'order_voided_from_shift_close',
    jsonb_build_object('reason', btrim(_reason), 'amount', v_order.total, 'table_label', v_order.table_label, 'session', v_order.cash_session_id)
  );
end;
$function$;

revoke all on function public.void_open_table(uuid, text) from public, anon;
grant execute on function public.void_open_table(uuid, text) to authenticated;

-- 6. Carry a table that is genuinely still eating into the next shift. With no
-- target session the ticket is detached and keeps no drawer, and settle_open_table
-- stamps it to whichever shift collects the money.
create or replace function public.carry_open_table(
  _order uuid,
  _to_session uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_to public.cash_sessions%rowtype;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select o.* into v_order from public.orders o where o.id = _order for update;
  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if v_order.deleted_at is not null then
    raise exception 'الطلب محذوف';
  end if;

  if v_order.order_type <> 'dine_in' then
    raise exception 'الطلب مش على طاولة';
  end if;

  if v_order.status not in ('draft', 'pending') or v_order.payment_status is distinct from 'unpaid' then
    raise exception 'الطاولة مش مفتوحة، مينفعش تتنقل';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not public.can_write(v_order.tenant_id, 'pos') then
    raise exception 'ليس لديك صلاحية نقطة البيع';
  end if;

  if _to_session is not null then
    select s.* into v_to from public.cash_sessions s where s.id = _to_session;
    if not found then
      raise exception 'الوردية المستهدفة غير موجودة';
    end if;
    if v_to.tenant_id <> v_order.tenant_id or v_to.branch_id <> v_order.branch_id then
      raise exception 'الوردية المستهدفة في فرع تاني';
    end if;
    if v_to.status <> 'open' then
      raise exception 'الوردية المستهدفة مقفولة';
    end if;
  end if;

  if v_order.cash_session_id is not distinct from _to_session then
    return 'الطاولة في الوردية دي بالفعل';
  end if;

  update public.orders
  set cash_session_id = _to_session, updated_at = now()
  where id = _order and tenant_id = v_order.tenant_id;

  insert into public.order_events (tenant_id, branch_id, order_id, actor_id, event_type, details)
  values (
    v_order.tenant_id, v_order.branch_id, _order, v_uid, 'order_carried_over',
    jsonb_build_object(
      'from_session', v_order.cash_session_id,
      'to_session', _to_session,
      'table_label', v_order.table_label,
      'amount', v_order.total
    )
  );

  if _to_session is null then
    return 'الطاولة اتعلقت من الوردية دي وهتتحصّل على أول وردية تفتح';
  end if;

  return 'الطاولة اتنقلت على الوردية المفتوحة';
end;
$function$;

revoke all on function public.carry_open_table(uuid, uuid) from public, anon;
grant execute on function public.carry_open_table(uuid, uuid) to authenticated;
