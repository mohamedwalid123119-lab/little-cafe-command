# Supabase Dependency Inventory

**Snapshot:** main branch at commit 03639830ddc2ea6532bf72e7dc1af7231c2bff16  
**Discovery method:** repository code search plus read-only Supabase project inspection.

## Direct application dependencies found

| Capability | Source locations | Migration consequence |
|---|---|---|
| Browser/server Supabase clients | src/integrations/supabase/client.ts; src/integrations/supabase/client.server.ts | Replace with server-owned data access; keep privileged credentials server-only. |
| Auth and token validation | src/lib/auth/service.ts; src/lib/auth/function-middleware.ts; src/integrations/supabase/auth-middleware.ts; src/routes/_authenticated/app.account.tsx | Replace sign-up/sign-in/session/recovery/token validation together. |
| Direct table queries | src/lib/queries.ts; src/routes/_authenticated/app.products.tsx; app.recipes.tsx; admin.tsx; app.pos.tsx; app.expenses.tsx; app.settings.tsx; CommercialControlCenter.tsx | Move reads/writes behind typed server services and explicit authorization. |
| RPC business logic | src/routes/_authenticated/app.tsx; onboarding.tsx; admin.tsx; app.products.tsx; app.reports.tsx; app.index.tsx; CommercialControlCenter.tsx; app.pos.tsx | Re-implement each database function's validations, transactions, locking, audit, and side effects. |
| Supabase Edge Functions | supabase/functions/platform-user-admin/index.ts; supabase/functions/tenant-user-admin/index.ts; called from admin.tsx and app.employees.tsx | Port user administration to authenticated server endpoints. |
| Object storage | src/routes/_authenticated/app.products.tsx | Product image upload, signed URL generation, replacement, and deletion currently use bucket product-images. If migrating, copy objects and update paths/authorization. |
| Realtime | No .channel() use found in repository code search | No channel-based dependency found; confirm any indirect/presence features before removing Supabase Realtime. |

## Critical business logic in the database

The live public schema includes tenant, branch, membership, profile, platform role, subscription, plan, billing, promotion, product, product variant, category, ingredient, recipe, recipe item, cost snapshot, supplier, purchase, inventory movement, inventory costing, cash session, order, order item, order event, cash movement, expense, audit, and support-session data.

Database functions include (non-exhaustive): order creation/sending/editing/payment/deletion/restoration, barista response, dashboard and profit reporting, recipe costing, tenant access checks, subscription management, platform admin tenant/member/billing/plan/promotion/expense operations, and support-session lifecycle.

The database is not merely CRUD. It contains business invariants that must remain atomic: inventory deduction and FIFO costing, cash ledger updates, order lifecycle transitions, subscription quota checks, tenant scoping, and platform-admin support access auditing.

## Authentication and authorization risks

- Current browser code makes direct Supabase Data API calls; the replacement should not simply expose a broad database API.
- Current authorization is enforced through a combination of Supabase Auth identity, RLS, SQL functions, tenant membership, role/module checks, and platform-admin/support checks.
- A replacement must validate identity, active membership, tenant scope, branch scope, role, module permission, subscription state, and support-session scope on the server for every protected operation.
- Existing user IDs are referenced across profiles, memberships, audit rows, and business records. Identity migration must preserve stable IDs or provide a complete mapping.
- The platform admin and cafe owner employee-management flows create/update users and passwords through Supabase Auth Admin. This must be replaced as an end-to-end capability, not just a login form.

## Migration priority

1. **Inventory and data model:** complete function, policy, trigger, view, extension, grant, storage, and secret inventory.
2. **Database compatibility:** provision independent PostgreSQL staging and verify all PostgreSQL features.
3. **Authentication:** prove the new provider can support existing phone-based staff accounts and platform-admin flows while preserving identity mapping.
4. **Server boundary:** replace direct browser database calls with server services; do not create an unauthenticated generic CRUD proxy.
5. **Business operations:** port and test transactions in order lifecycle, POS/cash, inventory/FIFO, recipes/costing, subscriptions, platform admin, and reporting.
6. **Files and operations:** migrate product images, monitoring, backups, restore drills, and deployment secrets.
7. **Cutover:** only after full parity, security review, financial reconciliation, and rollback rehearsal.

## Important exclusions

- No production data or schema was modified.
- No production secrets were read or changed.
- No Supabase functions were disabled.
- No Cloudflare production Worker was redeployed.
- No new database was provisioned.
