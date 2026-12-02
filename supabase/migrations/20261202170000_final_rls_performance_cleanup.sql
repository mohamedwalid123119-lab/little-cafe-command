begin;

-- The FK index created by the FK-index migration already covers this exact
-- column; remove the redundant manually-created duplicate.
drop index if exists public.tenants_admin_suspended_by_idx;

-- Preserve the legacy cafe-owner insert rule while evaluating auth.uid()
-- once per statement rather than once per candidate row.
do $policy_initplan$
begin
  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'cafes'
      and policyname = 'Authenticated users can create cafes'
  ) then
    execute $alter$
      alter policy "Authenticated users can create cafes"
      on public.cafes
      with check (owner_id = (select auth.uid()))
    $alter$;
  end if;
end;
$policy_initplan$;

commit;
