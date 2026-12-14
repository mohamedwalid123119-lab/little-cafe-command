-- Offline shifts and stock conflicts.
--
-- A till with no connection now opens and closes its shift on the device and
-- replays it in order when the network returns. Two things the database has to
-- accept for that to be exact instead of approximate:
--
--   1. A shift that opened offline has to keep the time it really opened, and the
--      open has to be idempotent: a lost answer must not open a second shift.
--   2. A shift that closed offline has to keep the time it really closed. Today
--      cash_session_guard stamps closed_at = now(), which would record the upload
--      time and stretch every offline shift to the moment the network came back.
--
-- It also adds the record of a stock conflict, so a sale two tills fought over is
-- visible to the owner instead of living only on the till that took the cash.
--
-- Additive only: no column is dropped, no existing row is rewritten, and both
-- calls keep working when called the old way.

begin;

-- 1. Idempotency for a shift opened on a device.
alter table public.cash_sessions
  add column if not exists client_ref text;

comment on column public.cash_sessions.client_ref is
  'The device''s own shift id, so a replayed open adopts the shift it already created instead of opening a second one.';

create unique index if not exists cash_sessions_tenant_client_ref_key
  on public.cash_sessions (tenant_id, client_ref)
  where client_ref is not null;

-- 2. Opening a shift, with the time it really opened.
create or replace function public.open_cash_session(
  _branch uuid,
  _opening_balance numeric,
  _opened_at timestamptz default null,
  _client_ref text default null
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_existing public.cash_sessions%rowtype;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select b.tenant_id into v_tenant
  from public.branches b
  where b.id = _branch
    and b.is_active;

  if v_tenant is null then
    raise exception 'الفرع غير موجود أو غير نشط';
  end if;

  if not public.platform_admin_has_operational_support_session(v_tenant)
     and not public.can_perform_action(v_tenant, 'open_shift') then
    raise exception 'فتح الوردية متاح للمالك أو المدير أو الكاشير';
  end if;

  if coalesce(_opening_balance, -1) < 0 then
    raise exception 'رصيد الفتح غير صحيح';
  end if;

  -- A replay of the same device open: hand back the shift it already created.
  if _client_ref is not null then
    select * into v_existing
    from public.cash_sessions s
    where s.tenant_id = v_tenant
      and s.client_ref = _client_ref;

    if found then
      return v_existing.id;
    end if;
  end if;

  -- One drawer per branch: a shift already open is the shift the offline sales
  -- belong to, and the till adopts it rather than opening a second one.
  select * into v_existing
  from public.cash_sessions s
  where s.tenant_id = v_tenant
    and s.branch_id = _branch
    and s.status = 'open'
  order by s.opened_at desc
  limit 1;

  if found then
    return v_existing.id;
  end if;

  if _opened_at is not null and _opened_at > now() + interval '10 minutes' then
    raise exception 'وقت فتح الوردية في المستقبل';
  end if;

  insert into public.cash_sessions (
    tenant_id,
    branch_id,
    opening_balance,
    status,
    opened_by,
    opened_at,
    client_ref
  )
  values (
    v_tenant,
    _branch,
    coalesce(_opening_balance, 0),
    'open',
    v_uid,
    coalesce(_opened_at, now()),
    _client_ref
  )
  returning id into v_existing.id;

  return v_existing.id;
end;
$function$;

revoke all on function public.open_cash_session(uuid, numeric, timestamptz, text) from public, anon;
grant execute on function public.open_cash_session(uuid, numeric, timestamptz, text) to authenticated;

-- 3. Closing a shift, with the time it really closed.
drop function if exists public.close_cash_session(uuid, numeric, text);

create or replace function public.close_cash_session(
  _session uuid,
  _closing_balance numeric,
  _notes text default null,
  _closed_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_session public.cash_sessions%rowtype;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select * into v_session
  from public.cash_sessions s
  where s.id = _session
  for update;

  if not found then
    raise exception 'الوردية غير موجودة';
  end if;

  if not public.platform_admin_has_operational_support_session(v_session.tenant_id)
     and not public.can_perform_action(v_session.tenant_id, 'close_shift') then
    raise exception 'هذا الإجراء متاح للمالك أو المدير أو الكاشير';
  end if;

  if v_session.status <> 'open' then
    raise exception 'الوردية مغلقة بالفعل';
  end if;

  if _closed_at is not null then
    if _closed_at < v_session.opened_at then
      raise exception 'وقت إغلاق الوردية قبل وقت فتحها';
    end if;
    if _closed_at > now() + interval '10 minutes' then
      raise exception 'وقت إغلاق الوردية في المستقبل';
    end if;
  end if;

  update public.cash_sessions
  set status = 'closed',
      closing_balance = _closing_balance,
      notes = coalesce(_notes, notes),
      -- The guard keeps a supplied time; without one it stamps now(), as before.
      closed_at = coalesce(_closed_at, now())
  where id = _session;
end;
$function$;

revoke all on function public.close_cash_session(uuid, numeric, text, timestamptz) from public, anon;
grant execute on function public.close_cash_session(uuid, numeric, text, timestamptz) to authenticated;

-- 4. The guard keeps the offline close time instead of overwriting it.
create or replace function public.cash_session_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'الوردية مغلقة ولا يمكن تعديلها';
  END IF;

  IF NEW.status = 'closed' AND auth.uid() IS NOT NULL
     AND NOT public.can_perform_action(OLD.tenant_id, 'close_shift') THEN
    RAISE EXCEPTION 'هذا الإجراء متاح للمالك أو المدير أو الكاشير';
  END IF;

  NEW.tenant_id := OLD.tenant_id;
  NEW.branch_id := OLD.branch_id;
  NEW.opened_by := OLD.opened_by;
  NEW.opened_at := OLD.opened_at;
  NEW.opening_balance := OLD.opening_balance;
  NEW.client_ref := OLD.client_ref;

  NEW.expected_balance :=
    OLD.opening_balance
    + COALESCE((
        SELECT sum(o.total)
        FROM public.orders o
        WHERE o.cash_session_id = OLD.id
          AND o.tenant_id = OLD.tenant_id
          AND o.branch_id = OLD.branch_id
          AND (o.payment_status = 'paid' OR (o.status = 'completed' AND o.payment_status IS NULL))
          AND o.status NOT IN ('cancelled', 'refunded')
          AND o.payment_method = 'cash'
          AND o.deleted_at IS NULL
      ), 0)
    - COALESCE((
        SELECT sum(o.total)
        FROM public.orders o
        WHERE o.cash_session_id = OLD.id
          AND o.tenant_id = OLD.tenant_id
          AND o.branch_id = OLD.branch_id
          AND (o.payment_status = 'refunded' OR o.status = 'refunded')
          AND o.payment_method = 'cash'
          AND o.deleted_at IS NULL
      ), 0)
    + COALESCE((
        SELECT sum(cm.amount)
        FROM public.cash_movements cm
        WHERE cm.cash_session_id = OLD.id
          AND cm.tenant_id = OLD.tenant_id
          AND cm.branch_id = OLD.branch_id
          AND cm.movement_type = 'deposit'
      ), 0)
    - COALESCE((
        SELECT sum(cm.amount)
        FROM public.cash_movements cm
        WHERE cm.cash_session_id = OLD.id
          AND cm.tenant_id = OLD.tenant_id
          AND cm.branch_id = OLD.branch_id
          AND cm.movement_type = 'withdrawal'
      ), 0);

  IF NEW.status = 'closed' THEN
    IF NEW.closing_balance IS NULL OR NEW.closing_balance < 0 THEN
      RAISE EXCEPTION 'يجب إدخال رصيد إغلاق صحيح';
    END IF;
    NEW.closed_by := auth.uid();
    -- A shift closed on a device keeps the time it closed; one closed online
    -- keeps the old behaviour and is stamped now.
    NEW.closed_at := COALESCE(NEW.closed_at, now());
    IF NEW.closed_at < OLD.opened_at THEN
      RAISE EXCEPTION 'وقت إغلاق الوردية قبل وقت فتحها';
    END IF;
  ELSE
    NEW.closing_balance := NULL;
    NEW.closed_by := NULL;
    NEW.closed_at := NULL;
  END IF;

  RETURN NEW;
END;
$function$;

-- 5. The record of a stock conflict, so the owner sees it.
create table if not exists public.offline_stock_conflicts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  branch_id uuid not null,
  device_id text,
  local_number text,
  sale_total numeric(14, 2) not null default 0,
  payment_method text,
  ingredient_name text,
  balance numeric(14, 3),
  server_error text,
  status text not null default 'open'
    check (status in ('open', 'adjusted', 'refunded', 'cash_kept')),
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (branch_id, tenant_id) references public.branches (id, tenant_id),
  unique (tenant_id, device_id, local_number)
);

create index if not exists offline_stock_conflicts_tenant_created_idx
  on public.offline_stock_conflicts (tenant_id, created_at desc);

alter table public.offline_stock_conflicts enable row level security;

drop policy if exists offline_stock_conflicts_select on public.offline_stock_conflicts;
create policy offline_stock_conflicts_select on public.offline_stock_conflicts
for select to authenticated
using (
  public.platform_admin_has_operational_support_session(tenant_id)
  or public.platform_admin_has_support_session(tenant_id)
  or public.has_module(tenant_id, 'pos')
  or public.has_module(tenant_id, 'reports')
);

drop policy if exists offline_stock_conflicts_insert on public.offline_stock_conflicts;
create policy offline_stock_conflicts_insert on public.offline_stock_conflicts
for insert to authenticated
with check (
  public.platform_admin_has_operational_support_session(tenant_id)
  or public.can_write(tenant_id, 'pos')
);

drop policy if exists offline_stock_conflicts_update on public.offline_stock_conflicts;
create policy offline_stock_conflicts_update on public.offline_stock_conflicts
for update to authenticated
using (
  public.platform_admin_has_operational_support_session(tenant_id)
  or public.can_write(tenant_id, 'pos')
)
with check (
  public.platform_admin_has_operational_support_session(tenant_id)
  or public.can_write(tenant_id, 'pos')
);

commit;
