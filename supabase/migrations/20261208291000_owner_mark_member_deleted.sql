-- tenant-user-admin deactivates a membership when the owner deletes an employee, but
-- the edge function is deployed by hand, so the marker that hides the row has to be
-- writable from the app as well. Owners cannot update memberships directly (the update
-- policy is platform-admin only), so this function does it for them, scoped to their own
-- tenant and never for an owner row.
--
-- 20261208290000_hide_deleted_memberships.sql adds memberships.deleted_at and hides
-- those rows from the employees screen; this closes the same gap for future deletions.

create or replace function public.owner_mark_member_deleted(_tenant uuid, _membership uuid, _reason text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  _actor uuid := auth.uid();
begin
  if _actor is null then
    raise exception 'جلسة الدخول غير صالحة';
  end if;

  if length(btrim(coalesce(_reason, ''))) < 5 then
    raise exception 'سبب الإجراء مطلوب';
  end if;

  if not exists (
    select 1
      from public.memberships o
     where o.tenant_id = _tenant
       and o.user_id = _actor
       and o.role = 'owner'
       and o.is_active
       and o.deleted_at is null
  ) then
    raise exception 'إدارة الموظفين متاحة لمالك الكافيه فقط';
  end if;

  update public.memberships m
     set deleted_at = now(),
         updated_at = now()
   where m.id = _membership
     and m.tenant_id = _tenant
     and m.role <> 'owner'
     and m.deleted_at is null;

  if not found then
    raise exception 'الموظف غير موجود';
  end if;
end;
$$;

revoke all on function public.owner_mark_member_deleted(uuid, uuid, text) from public;
revoke all on function public.owner_mark_member_deleted(uuid, uuid, text) from anon;
grant execute on function public.owner_mark_member_deleted(uuid, uuid, text) to authenticated;
