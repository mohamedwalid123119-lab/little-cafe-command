-- The refund tables carry two permissive SELECT policies each: a module-gated
-- one (reports or pos) and a "member_read" one that only checks that the caller
-- is an active member of the tenant. Permissive policies are OR'd, so the
-- member_read policy widens the module gate and lets any active member - a
-- barista with no modules at all - read refunds and refund lines.
--
-- This narrows the two member_read policies so they require the membership AND
-- the same reports-or-pos module check as their sibling policies. Nothing else
-- changes: no data is touched, no other policy is dropped.
--
-- Not applied. Prepared for review only.

drop policy if exists order_refunds_member_read on public.order_refunds;
create policy order_refunds_member_read on public.order_refunds
  for select to authenticated
  using (
    exists (
      select 1
      from public.memberships m
      where m.tenant_id = order_refunds.tenant_id
        and m.user_id = (select auth.uid())
        and m.is_active
    )
    and (
      public.has_module(order_refunds.tenant_id, 'reports')
      or public.has_module(order_refunds.tenant_id, 'pos')
    )
  );

drop policy if exists order_refund_items_member_read on public.order_refund_items;
create policy order_refund_items_member_read on public.order_refund_items
  for select to authenticated
  using (
    exists (
      select 1
      from public.memberships m
      join public.order_refunds r
        on r.id = order_refund_items.refund_id
       and r.tenant_id = order_refund_items.tenant_id
      where m.tenant_id = order_refund_items.tenant_id
        and m.user_id = (select auth.uid())
        and m.is_active
    )
    and (
      public.has_module(order_refund_items.tenant_id, 'reports')
      or public.has_module(order_refund_items.tenant_id, 'pos')
    )
  );
