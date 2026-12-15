-- Two things the till had to do by hand on the database during a live shift.
--
-- 1. A guest moves to another table. A table is not a record of its own: the
--    number lives on the ticket as orders.table_label, so moving a guest is one
--    label change on the whole open ticket plus a line in the order's log saying
--    who moved it, from where and to where. A table that already carries an open
--    ticket is never merged or overwritten: the server names the ticket that is
--    already sitting there and the till asks the cashier before the two share a
--    table (which the schema already allows).
--
-- 2. A guest cancels one drink after the bar has taken the order. Editing the
--    whole ticket is refused once the barista accepts («لا يمكن تعديل الطلب بعد
--    قبول الباريستا»), and voiding the bill is far too much for one line.
--    remove_order_item takes a single line off, recomputes the bill with exactly
--    the formula update_draft_order_internal uses, keeps the ticket open and
--    leaves the removal in the order's log with who removed it and why.
--
-- No stock moves in either action. A ticket takes its ingredients out of the store
-- when it is paid (create_sale), so an unpaid line that never reached payment has
-- nothing to give back; a ticket that does have sale movements is refused here so
-- stock is never reversed twice, and a paid bill is refused outright.

begin;

-- 1. Move the whole open ticket to another table ------------------------------

create or replace function public.move_order_table(
  _order uuid,
  _table_label text,
  _allow_shared boolean default false
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_other public.orders%rowtype;
  v_t public.tenants%rowtype;
  v_support boolean;
  v_target text := public.normalize_table_label(_table_label);
  v_current text;
  v_shared_count integer := 0;
  v_shared_numbers text := '';
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select o.* into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if v_order.deleted_at is not null then
    raise exception 'الفاتورة دي في المحذوفات؛ استعادها الأول';
  end if;

  v_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);

  if not v_support and (
    not public.can_write(v_order.tenant_id, 'pos')
    or not exists (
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
    )
  ) then
    raise exception 'ليس لديك صلاحية نقل الفاتورة';
  end if;

  if v_order.order_type <> 'dine_in' then
    raise exception 'نقل الطاولة متاح لطلبات الصالة بس';
  end if;

  if v_order.status not in ('draft', 'pending')
     or v_order.payment_status is distinct from 'unpaid' then
    raise exception 'الفاتورة دي مش مفتوحة، مينفعش تتنقل';
  end if;

  if v_order.cash_session_id is null or not exists (
    select 1
    from public.cash_sessions cs
    where cs.id = v_order.cash_session_id
      and cs.tenant_id = v_order.tenant_id
      and cs.branch_id = v_order.branch_id
      and cs.status = 'open'
  ) then
    raise exception 'وردية الفاتورة مقفولة؛ مينفعش تنقل طاولتها';
  end if;

  if v_target is null then
    raise exception 'اختار رقم الطاولة';
  end if;

  if char_length(v_target) > 80 then
    raise exception 'رقم الطاولة طويل جداً';
  end if;

  v_current := public.normalize_table_label(v_order.table_label);

  if v_current is not distinct from v_target then
    raise exception 'الفاتورة أصلاً على الطاولة %', v_target;
  end if;

  select t.* into v_t
  from public.tenants t
  where t.id = v_order.tenant_id;

  if not found then
    raise exception 'بيانات الكافيه غير موجودة';
  end if;

  -- Who else is sitting on the target table right now. The two tickets stay two
  -- tickets: the cashier decides whether they share the table.
  select count(*),
         coalesce(string_agg('#' || o.order_number::text, ' · ' order by o.created_at, o.id), '')
    into v_shared_count, v_shared_numbers
  from public.orders o
  where o.tenant_id = v_order.tenant_id
    and o.branch_id = v_order.branch_id
    and o.id <> v_order.id
    and o.order_type = 'dine_in'
    and o.status in ('draft', 'pending')
    and o.payment_status = 'unpaid'
    and o.deleted_at is null
    and public.normalize_table_label(o.table_label) = v_target;

  if v_shared_count > 0 and not coalesce(_allow_shared, false) then
    select o.* into v_other
    from public.orders o
    where o.tenant_id = v_order.tenant_id
      and o.branch_id = v_order.branch_id
      and o.id <> v_order.id
      and o.order_type = 'dine_in'
      and o.status in ('draft', 'pending')
      and o.payment_status = 'unpaid'
      and o.deleted_at is null
      and public.normalize_table_label(o.table_label) = v_target
    order by o.created_at, o.id
    limit 1;

    raise exception 'الطاولة % عليها فاتورة مفتوحة رقم % بمبلغ % %. تنقل الفاتورة رقم % عليها برضه؟',
      v_target, v_other.order_number, v_other.total, v_t.currency, v_order.order_number
      using detail = jsonb_build_object(
        'code', 'target_table_has_ticket',
        'order_id', v_other.id,
        'order_number', v_other.order_number,
        'total', v_other.total,
        'table_label', v_target,
        'open_count', v_shared_count
      )::text,
      hint = 'أعد الإرسال مع _allow_shared = true للنقل مع وجود فاتورة مفتوحة على الطاولة.';
  end if;

  update public.orders
  set table_label = left(btrim(regexp_replace(coalesce(_table_label, ''), '\s+', ' ', 'g')), 80),
      updated_at = now()
  where id = v_order.id
    and tenant_id = v_order.tenant_id;

  insert into public.order_events (tenant_id, branch_id, order_id, actor_id, event_type, details)
  values (
    v_order.tenant_id, v_order.branch_id, v_order.id, v_uid, 'table_moved',
    jsonb_build_object(
      'order_number', v_order.order_number,
      'from_table', v_order.table_label,
      'to_table', v_target,
      'shared_with', nullif(v_shared_numbers, '')
    )
  );
end;
$function$;

comment on function public.move_order_table(uuid, text, boolean) is
  'نقل فاتورة صالة مفتوحة لطاولة تانية: يغيّر رقم الطاولة على الفاتورة كلها ويسجل مين نقلها ومن فين لفين.';

-- 2. Take one line off an open ticket ----------------------------------------

create or replace function public.remove_order_item(
  _order uuid,
  _item_id uuid,
  _reason text default null
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_t public.tenants%rowtype;
  v_item public.order_items%rowtype;
  v_support boolean;
  v_lines integer := 0;
  v_sub numeric := 0;
  v_disc numeric := 0;
  v_tax numeric := 0;
  v_service numeric := 0;
  v_total numeric := 0;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select o.* into v_order
  from public.orders o
  where o.id = _order
  for update;

  if not found then
    raise exception 'الطلب غير موجود';
  end if;

  if v_order.deleted_at is not null then
    raise exception 'الفاتورة دي في المحذوفات؛ استعادها الأول';
  end if;

  v_support := public.platform_admin_has_operational_support_session(v_order.tenant_id);

  if not v_support and (
    not public.can_write(v_order.tenant_id, 'pos')
    or not exists (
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
    )
  ) then
    raise exception 'ليس لديك صلاحية تعديل هذه الفاتورة';
  end if;

  if v_order.status not in ('draft', 'pending')
     or v_order.payment_status is distinct from 'unpaid' then
    raise exception 'مسح صنف متاح للفاتورة المفتوحة اللي لسه ما اتحصّلتش. الفاتورة المدفوعة ليها مرتجع';
  end if;

  if v_order.cash_session_id is null or not exists (
    select 1
    from public.cash_sessions cs
    where cs.id = v_order.cash_session_id
      and cs.tenant_id = v_order.tenant_id
      and cs.branch_id = v_order.branch_id
      and cs.status = 'open'
  ) then
    raise exception 'وردية الفاتورة مقفولة؛ مينفعش تعدل أصنافها';
  end if;

  select oi.* into v_item
  from public.order_items oi
  where oi.id = _item_id
    and oi.order_id = v_order.id
    and oi.tenant_id = v_order.tenant_id
  for update;

  if not found then
    raise exception 'الصنف ده مش موجود في الفاتورة';
  end if;

  if coalesce(v_item.refunded_quantity, 0) > 0 then
    raise exception 'الصنف ده عليه مرتجع؛ مينفعش يتحذف';
  end if;

  select count(*) into v_lines
  from public.order_items oi
  where oi.order_id = v_order.id
    and oi.tenant_id = v_order.tenant_id;

  if v_lines <= 1 then
    raise exception 'مينفعش تمسح آخر صنف في الفاتورة. لو الطلب خلص، احذف الفاتورة نفسها.';
  end if;

  -- Money already took stock out of the store; that line has to come back through
  -- the refund, never through this delete.
  if exists (
    select 1
    from public.inventory_movements m
    where m.reference_id = v_order.id
      and m.movement_type = 'sale'
  ) then
    raise exception 'الفاتورة دي اتحصّلت والمخزون اتصرف منها؛ استخدم المرتجع بدل مسح الصنف';
  end if;

  select t.* into v_t
  from public.tenants t
  where t.id = v_order.tenant_id;

  if not found then
    raise exception 'بيانات الكافيه غير موجودة';
  end if;

  -- The order log reads the reason from here, so the line's removal says why.
  perform set_config('cafeos.item_removal_reason', coalesce(btrim(_reason), ''), true);

  delete from public.order_items
  where id = v_item.id
    and order_id = v_order.id
    and tenant_id = v_order.tenant_id;

  -- The bill is rebuilt with the same formula update_draft_order_internal uses:
  -- discount never exceeds the items, the service charge is taken on what the
  -- guest pays for the items, and VAT is then taken on items plus service.
  select coalesce(sum(round(oi.quantity * oi.unit_price, 2)), 0)
    into v_sub
  from public.order_items oi
  where oi.order_id = v_order.id
    and oi.tenant_id = v_order.tenant_id;

  v_disc := least(greatest(coalesce(v_order.discount, 0), 0), v_sub);

  v_service := round(
    (v_sub - v_disc) * coalesce(v_t.service_percent, 0) / 100,
    2
  );

  if coalesce(v_t.prices_include_vat, false) then
    v_total := v_sub - v_disc + v_service;
    if coalesce(v_t.vat_percent, 0) > 0 then
      v_tax := round(
        v_total - v_total / (1 + v_t.vat_percent / 100),
        2
      );
    end if;
  else
    v_tax := round(
      (v_sub - v_disc + v_service) * coalesce(v_t.vat_percent, 0) / 100,
      2
    );
    v_total := v_sub - v_disc + v_service + v_tax;
  end if;

  update public.orders
  set subtotal = v_sub,
      discount = v_disc,
      service = v_service,
      tax = v_tax,
      total = v_total,
      updated_at = now()
  where id = v_order.id
    and tenant_id = v_order.tenant_id;
end;
$function$;

comment on function public.remove_order_item(uuid, uuid, text) is
  'مسح صنف واحد من فاتورة مفتوحة غير مدفوعة وإعادة حساب الفاتورة، مع تسجيل مين مسحه وليه في سجل الطلب.';

-- 3. The order log keeps the reason a line was removed ------------------------

create or replace function public.capture_order_event()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
DECLARE
  v_order_id uuid;
  v_tenant_id uuid;
  v_branch_id uuid;
  v_event_type text;
  v_details jsonb := '{}'::jsonb;
BEGIN
  IF tg_table_name = 'orders' THEN
    v_order_id := coalesce(new.id, old.id);
    v_tenant_id := coalesce(new.tenant_id, old.tenant_id);
    v_branch_id := coalesce(new.branch_id, old.branch_id);

    IF tg_op = 'DELETE' THEN
      v_event_type := 'order_deleted';
      v_details := jsonb_build_object(
        'order_number', old.order_number,
        'order_type', old.order_type,
        'status', old.status,
        'payment_status', old.payment_status,
        'total', old.total,
        'table_label', old.table_label,
        'deleted_snapshot', to_jsonb(old)
      );
    ELSIF tg_op = 'INSERT' THEN
      v_event_type := 'order_created';
      v_details := jsonb_build_object(
        'order_number', new.order_number,
        'order_type', new.order_type,
        'status', new.status,
        'total', new.total,
        'table_label', new.table_label
      );
    ELSIF old.deleted_at IS NULL AND new.deleted_at IS NOT NULL THEN
      v_event_type := 'order_soft_deleted';
      v_details := jsonb_build_object(
        'order_number', new.order_number,
        'deleted_by', new.deleted_by,
        'deleted_at', new.deleted_at,
        'previous_status', old.status,
        'current_status', new.status,
        'payment_status', new.payment_status,
        'total', new.total,
        'reason_and_notes', new.notes
      );
    ELSIF old.deleted_at IS NOT NULL AND new.deleted_at IS NULL THEN
      v_event_type := 'order_restored';
      v_details := jsonb_build_object(
        'order_number', new.order_number,
        'restored_by', auth.uid(),
        'restored_at', now(),
        'previous_status', old.status,
        'current_status', new.status,
        'payment_status', new.payment_status,
        'total', new.total
      );
    ELSE
      v_event_type := 'order_updated';
      v_details := jsonb_build_object(
        'old_status', old.status,
        'new_status', new.status,
        'old_total', old.total,
        'new_total', new.total,
        'old_discount', old.discount,
        'new_discount', new.discount,
        'old_payment_method', old.payment_method,
        'new_payment_method', new.payment_method,
        'old_payment_status', old.payment_status,
        'new_payment_status', new.payment_status,
        'old_table_label', old.table_label,
        'new_table_label', new.table_label,
        'old_barista_status', old.barista_status,
        'new_barista_status', new.barista_status,
        'deleted_at', new.deleted_at
      );
    END IF;
  ELSIF tg_table_name = 'order_items' THEN
    IF tg_op = 'DELETE' THEN
      v_order_id := old.order_id;
    ELSE
      v_order_id := new.order_id;
    END IF;

    SELECT o.tenant_id, o.branch_id
      INTO v_tenant_id, v_branch_id
    FROM public.orders o
    WHERE o.id = v_order_id;

    IF v_tenant_id IS NULL OR v_branch_id IS NULL THEN
      RETURN NULL;
    END IF;

    IF tg_op = 'INSERT' THEN
      v_event_type := 'item_added';
      v_details := jsonb_build_object(
        'product_name', new.product_name,
        'quantity', new.quantity,
        'unit_price', new.unit_price,
        'notes', new.notes
      );
    ELSIF tg_op = 'UPDATE' THEN
      v_event_type := 'item_updated';
      v_details := jsonb_build_object(
        'old_product_name', old.product_name,
        'new_product_name', new.product_name,
        'old_quantity', old.quantity,
        'new_quantity', new.quantity,
        'old_unit_price', old.unit_price,
        'new_unit_price', new.unit_price,
        'old_notes', old.notes,
        'new_notes', new.notes
      );
    ELSE
      v_event_type := 'item_removed';
      v_details := jsonb_build_object(
        'product_name', old.product_name,
        'quantity', old.quantity,
        'unit_price', old.unit_price,
        'notes', old.notes,
        -- Set by remove_order_item while it deletes the line; empty for every
        -- other removal path, which keeps this function's old behaviour.
        'reason', nullif(current_setting('cafeos.item_removal_reason', true), '')
      );
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  IF v_order_id IS NOT NULL AND v_tenant_id IS NOT NULL AND v_branch_id IS NOT NULL THEN
    INSERT INTO public.order_events (
      tenant_id, branch_id, order_id, actor_id, event_type, details
    ) VALUES (
      v_tenant_id, v_branch_id, v_order_id, auth.uid(), v_event_type, v_details
    );
  END IF;

  IF tg_op = 'DELETE' THEN
    RETURN old;
  END IF;
  RETURN new;
END;
$function$;

grant execute on function public.move_order_table(uuid, text, boolean) to authenticated;
grant execute on function public.remove_order_item(uuid, uuid, text) to authenticated;

commit;
