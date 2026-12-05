begin;

-- Explicit provenance and cashier-review lifecycle for public QR orders.
alter table public.orders
  add column if not exists order_source text not null default 'pos',
  add column if not exists online_order_status text,
  add column if not exists online_order_reviewed_at timestamptz,
  add column if not exists online_order_reviewed_by uuid references auth.users(id) on delete set null,
  add column if not exists online_order_cancelled_at timestamptz,
  add column if not exists online_order_cancelled_by uuid references auth.users(id) on delete set null,
  add column if not exists online_order_cancel_reason text;

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.orders'::regclass and conname='orders_order_source_check') then
    alter table public.orders add constraint orders_order_source_check check (order_source in ('pos','qr'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.orders'::regclass and conname='orders_online_order_status_check') then
    alter table public.orders add constraint orders_online_order_status_check
      check (online_order_status is null or online_order_status in ('awaiting_cashier','accepted','sent','cancelled'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.orders'::regclass and conname='orders_online_cancel_reason_length_check') then
    alter table public.orders add constraint orders_online_cancel_reason_length_check
      check (online_order_cancel_reason is null or char_length(online_order_cancel_reason) <= 500);
  end if;
end
$constraints$;

create index if not exists idx_orders_online_cashier_queue
  on public.orders (tenant_id, branch_id, cash_session_id, created_at desc)
  where order_source = 'qr'
    and online_order_status in ('awaiting_cashier','cancelled')
    and deleted_at is null;

-- Expand the set of curated menu themes.
alter table public.tenant_menu_settings
  drop constraint if exists tenant_menu_settings_template_key_check;
alter table public.tenant_menu_settings
  add constraint tenant_menu_settings_template_key_check
  check (template_key in ('classic','premium','minimal','editorial','botanical','modern','bistro','signature'));

-- Public QR submission creates an inbox item. It must not reach the barista
-- until a cashier explicitly accepts it.
do $qr_submit$
declare
  v_def text;
begin
  select pg_get_functiondef('public.submit_public_menu_order(uuid,jsonb,text)'::regprocedure) into v_def;
  v_def := replace(v_def,
    '    barista_status,
    sent_to_barista_at
  )
  values (',
    '    barista_status,
    sent_to_barista_at,
    order_source,
    online_order_status
  )
  values (');
  v_def := replace(v_def,
    '    ''sent'',
    now()
  )
  returning id, order_number',
    '    ''not_sent'',
    null,
    ''qr'',
    ''awaiting_cashier''
  )
  returning id, order_number');
  if position('order_source' in v_def) = 0
     or position('awaiting_cashier' in v_def) = 0 then
    raise exception 'Could not safely update submit_public_menu_order for cashier review';
  end if;
  execute v_def;
end
$qr_submit$;

-- One atomic decision: acceptance sends the order to the barista; cancellation
-- records a durable status and keeps the order and its items for the audit trail.
create or replace function public.review_online_menu_order(
  _order uuid,
  _decision text,
  _reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_reason text := nullif(left(trim(coalesce(_reason, '')), 500), '');
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if coalesce(_decision, '') not in ('accept','send','cancel') then
    raise exception 'قرار الطلب غير صحيح';
  end if;

  select o.* into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if v_order.order_source <> 'qr'
     or v_order.online_order_status is null
     or v_order.online_order_status not in ('awaiting_cashier','accepted')
     or v_order.status <> 'pending'
     or v_order.payment_status is distinct from 'unpaid'
     or v_order.deleted_at is not null then
    raise exception 'تم التعامل مع الطلب بالفعل أو لم يعد متاحًا للمراجعة';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not public.can_write(v_order.tenant_id, 'pos') then
    raise exception 'ليس لديك صلاحية مراجعة طلبات الأونلاين';
  end if;

  if not public.platform_admin_has_operational_support_session(v_order.tenant_id)
     and not exists (
       select 1
       from public.memberships m
       where m.tenant_id = v_order.tenant_id
         and m.user_id = v_uid
         and m.is_active
         and m.role::text in ('owner','manager','cashier')
         and (m.role::text = 'owner' or m.branch_id is null or m.branch_id = v_order.branch_id)
     ) then
    raise exception 'ليس لديك صلاحية مراجعة طلبات هذا الفرع';
  end if;

  if _decision in ('accept','send') and (
    v_order.cash_session_id is null or not exists (
      select 1 from public.cash_sessions cs
      where cs.id = v_order.cash_session_id
        and cs.tenant_id = v_order.tenant_id
        and cs.branch_id = v_order.branch_id
        and cs.status = 'open'
    )
  ) then
    raise exception 'وردية الطلب مغلقة؛ لا يمكن قبول الطلب أو إرساله للباريستا';
  end if;

  if _decision = 'accept' then
    if v_order.online_order_status <> 'awaiting_cashier' then
      raise exception 'تم قبول الطلب بالفعل؛ استخدم إرسال للباريستا';
    end if;

    update public.orders
    set online_order_status = 'accepted',
        online_order_reviewed_at = now(),
        online_order_reviewed_by = v_uid,
        updated_at = now()
    where id = _order and tenant_id = v_order.tenant_id;

    insert into public.order_events (tenant_id, branch_id, order_id, actor_id, event_type, details)
    values (v_order.tenant_id, v_order.branch_id, _order, v_uid, 'online_order_accepted',
      jsonb_build_object('order_number', v_order.order_number, 'table_label', v_order.table_label));

  elsif _decision = 'send' then
    if v_order.online_order_status <> 'accepted' then
      raise exception 'اقبل الطلب أولاً قبل إرساله للباريستا';
    end if;

    update public.orders
    set online_order_status = 'sent',
        barista_status = 'sent',
        sent_to_barista_at = now(),
        barista_rejection_reason = null,
        barista_responded_at = null,
        updated_at = now()
    where id = _order and tenant_id = v_order.tenant_id;

    insert into public.order_events (tenant_id, branch_id, order_id, actor_id, event_type, details)
    values (v_order.tenant_id, v_order.branch_id, _order, v_uid, 'online_order_sent_to_barista',
      jsonb_build_object('order_number', v_order.order_number, 'table_label', v_order.table_label));

  else
    update public.orders
    set online_order_status = 'cancelled',
        online_order_cancelled_at = now(),
        online_order_cancelled_by = v_uid,
        online_order_cancel_reason = v_reason,
        updated_at = now()
    where id = _order and tenant_id = v_order.tenant_id;

    insert into public.order_events (tenant_id, branch_id, order_id, actor_id, event_type, details)
    values (v_order.tenant_id, v_order.branch_id, _order, v_uid, 'online_order_cancelled',
      jsonb_build_object('order_number', v_order.order_number, 'table_label', v_order.table_label, 'reason', v_reason));
  end if;
end;
$function$;

revoke all on function public.review_online_menu_order(uuid,text,text) from public, anon;
grant execute on function public.review_online_menu_order(uuid,text,text) to authenticated;

-- Prevent any alternate cashier RPC from bypassing the review step.
do $guard_pay$
declare v_def text;
begin
  select pg_get_functiondef('public.pay_order(uuid,text)'::regprocedure) into v_def;
  v_def := replace(v_def,
    '  if v_order.status <> ''pending''',
    '  if v_order.order_source = ''qr'' and v_order.online_order_status = ''cancelled'' then
    raise exception ''لا يمكن تحصيل طلب أونلاين ملغي'';
  end if;

  if v_order.order_source = ''qr'' and v_order.online_order_status is distinct from ''sent'' then
    raise exception ''يجب إرسال طلب الأونلاين للباريستا أولاً'';
  end if;

  if v_order.status <> ''pending''');
  if position('يجب إرسال طلب الأونلاين للباريستا أولاً' in v_def) = 0 then
    raise exception 'Could not safely protect pay_order';
  end if;
  execute v_def;
end
$guard_pay$;

do $guard_send$
declare v_def text;
begin
  select pg_get_functiondef('public.send_order_to_barista(uuid)'::regprocedure) into v_def;
  v_def := replace(v_def,
    '  if v_order.status <> ''pending''',
    '  if v_order.order_source = ''qr'' and v_order.online_order_status is distinct from ''sent'' then
    raise exception ''يجب إرسال طلب الأونلاين للباريستا من شاشة الكاشير أولاً'';
  end if;

  if v_order.status <> ''pending''');
  if position('إرسال طلب الأونلاين للباريستا من شاشة الكاشير' in v_def) = 0 then
    raise exception 'Could not safely protect send_order_to_barista';
  end if;
  execute v_def;
end
$guard_send$;

commit;
