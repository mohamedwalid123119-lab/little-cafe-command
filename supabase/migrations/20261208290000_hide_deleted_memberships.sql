-- Deleting an employee only flipped memberships.is_active to false, so the row stayed
-- in the employees table as a nameless «موقوف» line: the profiles select policy uses
-- shares_tenant_with(), which needs both memberships to be active, so the deleted
-- person's name and phone can no longer be read by the owner.
--
-- The row itself still matters. Orders, cash sessions and inventory movements point at
-- that user_id, and the audit trail says who created and deleted the account. So a
-- deleted membership is marked here instead of removed, and the employees screen
-- (src/lib/queries.ts -> members) hides rows that carry deleted_at.

alter table public.memberships
  add column if not exists deleted_at timestamptz;

comment on column public.memberships.deleted_at is
  'وقت حذف الموظف من الكافيه. الصف يبقى للسجل، وشاشة الموظفين تخفيه.';

create index if not exists memberships_tenant_not_deleted_idx
  on public.memberships (tenant_id)
  where deleted_at is null;

-- Two test accounts in «كافيه تجريبي» were deleted through the app before this column
-- existed. They are kept because records point at them: the cashier holds order #62 and
-- a closed cash session, the manager holds order #64, a closed cash session and five
-- inventory movements. Marking them deleted takes them off the employees table without
-- touching those records.
update public.memberships
   set deleted_at = coalesce(updated_at, now())
 where deleted_at is null
   and tenant_id = '6ea46765-31c6-4f49-b2b1-316e093cd687'
   and user_id in (
     '75e5b775-0fc8-4788-a02e-671488ea96ee', -- كاشير اختبار أوفلاين
     'c0aba63b-c1b6-419d-9f6c-ade17d755344'  -- مدير شيشة اختبار
   );
