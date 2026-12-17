-- Deleting a cafe for good.
--
-- Archiving hides a cafe and keeps every row. That is the right default, but it
-- leaves no way to clear a cafe that was a mistake, a test, or a customer who
-- walked away and asked for removal: today that takes a hand-written DELETE over
-- every table. This gives the platform owner one audited action instead.
--
-- It is deliberately hard to fire by accident: the caller has to type the cafe
-- name exactly, give a reason, and a cafe that still has paid platform invoices
-- cannot be deleted while it is running — stop or archive it first, so the money
-- trail is never erased under a live account.
--
-- Rows are removed from every public table that keys on tenant_id, in passes, so
-- foreign-key order takes care of itself. Login accounts that belonged only to
-- this cafe go too; an account that still belongs to another cafe, or that holds
-- a platform role, is left alone.

create or replace function private.platform_admin_delete_tenant(
  _tenant_id uuid,
  _confirm_name text,
  _reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_tenant public.tenants%rowtype;
  v_reason text := nullif(trim(coalesce(_reason, '')), '');
  v_confirm text := trim(coalesce(_confirm_name, ''));
  v_paid integer := 0;
  v_stopped boolean := false;
  v_sub public.subscriptions%rowtype;
  v_members uuid[] := '{}';
  v_deleted jsonb := '{}'::jsonb;
  v_table text;
  v_count bigint;
  v_pass integer := 0;
  v_progress boolean;
  v_users text[] := '{}';
  v_user uuid;
  v_kept text[] := '{}';
  v_total bigint := 0;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: حذف الكافيهات لمالك المنصة فقط' using errcode = '42501';
  end if;

  select * into v_tenant from public.tenants where id = _tenant_id;
  if not found then raise exception 'الكافيه غير موجود'; end if;

  if v_reason is null or char_length(v_reason) < 5 then
    raise exception 'اكتب سبب الحذف (5 أحرف على الأقل)';
  end if;
  if v_confirm = '' or lower(v_confirm) <> lower(trim(v_tenant.name)) then
    raise exception 'اسم الكافيه غير مطابق. اكتب اسم الكافيه كما هو لتأكيد الحذف';
  end if;

  select count(*) into v_paid
  from public.platform_billing_records b
  where b.tenant_id = _tenant_id and b.status in ('paid', 'refunded');

  select * into v_sub from public.subscriptions s
  where s.tenant_id = _tenant_id order by s.created_at desc limit 1;

  v_stopped := coalesce(v_tenant.is_archived, false)
    or v_tenant.status::text in ('suspended', 'cancelled')
    or (v_sub.id is not null and (
      v_sub.status::text in ('expired', 'cancelled', 'suspended', 'paused')
      or (coalesce(v_sub.current_period_end, v_sub.trial_ends_at) is not null
          and coalesce(v_sub.current_period_end, v_sub.trial_ends_at) < now())
    ));

  if v_paid > 0 and not v_stopped then
    raise exception 'الكافيه عليه % فاتورة مدفوعة وهو لسه شغال. أوقف الكافيه أو أرشفه الأول وبعدها احذفه', v_paid;
  end if;

  select coalesce(array_agg(distinct m.user_id), '{}') into v_members
  from public.memberships m where m.tenant_id = _tenant_id;

  loop
    v_progress := false;
    v_pass := v_pass + 1;
    for v_table in
      select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and exists (
          select 1 from pg_attribute a
          where a.attrelid = c.oid and a.attname = 'tenant_id'
            and a.attnum > 0 and not a.attisdropped
        )
      order by c.relname
    loop
      begin
        execute format('delete from public.%I where tenant_id = $1', v_table) using _tenant_id;
        get diagnostics v_count = row_count;
        if v_count > 0 then
          v_progress := true;
          v_total := v_total + v_count;
          v_deleted := v_deleted || jsonb_build_object(v_table, v_count);
        end if;
      exception
        when foreign_key_violation then
          null; -- a parent row still points here; retried on the next pass
        when others then
          raise;
      end;
    end loop;
    exit when not v_progress or v_pass > 15;
  end loop;

  delete from public.tenants where id = _tenant_id;

  foreach v_user in array v_members loop
    if exists (select 1 from public.memberships m where m.user_id = v_user)
       or exists (select 1 from public.user_roles r where r.user_id = v_user) then
      v_kept := v_kept || v_user::text;
    else
      delete from auth.users u where u.id = v_user;
      v_users := v_users || v_user::text;
    end if;
  end loop;

  insert into public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  values (
    null, v_actor, 'platform_admin.tenant_deleted', 'tenant', _tenant_id,
    'حذف كافيه نهائيًا: ' || v_tenant.name,
    jsonb_build_object(
      'reason', v_reason,
      'tenant_id', _tenant_id,
      'tenant_name', v_tenant.name,
      'tenant_phone', v_tenant.phone,
      'tenant_status', v_tenant.status,
      'was_archived', v_tenant.is_archived,
      'paid_invoices', v_paid,
      'deleted_rows', v_total,
      'tables', v_deleted,
      'deleted_users', to_jsonb(v_users),
      'kept_users', to_jsonb(v_kept),
      'passes', v_pass
    )
  );

  return jsonb_build_object(
    'tenant_id', _tenant_id,
    'tenant_name', v_tenant.name,
    'deleted_rows', v_total,
    'tables', v_deleted,
    'deleted_users', to_jsonb(v_users),
    'kept_users', to_jsonb(v_kept)
  );
end;
$function$;

create or replace function public.platform_admin_delete_tenant(
  _tenant_id uuid,
  _confirm_name text,
  _reason text
) returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.platform_admin_delete_tenant(_tenant_id, _confirm_name, _reason)
$function$;

revoke all on function public.platform_admin_delete_tenant(uuid, text, text) from public, anon;
grant execute on function public.platform_admin_delete_tenant(uuid, text, text) to authenticated;
revoke all on function private.platform_admin_delete_tenant(uuid, text, text) from public, anon, authenticated;
