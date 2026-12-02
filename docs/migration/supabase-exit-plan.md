# Supabase Exit — Migration Plan

**Status:** Discovery complete; implementation not yet switched or deployed  
**Working branch:** feat/independent-cloudflare-backend  
**Production safety:** Supabase production remains the source of truth. No production schema, data, secrets, or deployment have been changed.

## Executive finding

CAFE OS is not currently a standalone Cloudflare backend. Cloudflare Workers hosts the TanStack Start application, while Supabase currently provides:

- PostgreSQL application database, row-level security, policies, triggers, views, and RPC functions.
- Supabase Auth and access-token/session lifecycle.
- Two active Edge Functions: platform-user-admin and tenant-user-admin.
- Storage and realtime usage still require a source-code inventory before they can be declared unused.

The repository contains both supabase/migrations and a separate historical drizzle/migrations tree. The latter must not be assumed to represent the live Supabase schema: the live migration history and live tables have diverged in naming/versioning. Do not blindly replay either migration directory into a new database.

## Current live footprint (read-only discovery)

- Supabase project: Coffe os, region eu-central-1, PostgreSQL 17.11, status ACTIVE_HEALTHY.
- Public schema: 50+ application tables/views were enumerated; live data includes tenants, memberships, products, orders, order items, cash sessions, audit logs, subscriptions, support sessions, and billing data.
- Live migration history contains dozens of migrations, including tenant security/RLS, order lifecycle, inventory costing, subscription billing, platform admin, and operational support.
- Two Supabase Edge Functions are active.
- Cloudflare account currently has the little-cafe-command Worker. Discovery found no D1 databases and no Hyperdrive configurations in the connected account.
- wrangler.jsonc currently deploys src/server.ts; it has no database binding.
- src/integrations/supabase/client.ts, client.server.ts, src/lib/auth/service.ts, and server middleware show direct Supabase dependencies.
- The current auth architecture decision is documented in docs/architecture/authentication.md and explicitly assigns authentication and PostgreSQL to Supabase.

## Proposed target architecture

Preferred direction for preserving PostgreSQL semantics and reducing rewrite risk:

1. **Application/API:** Cloudflare Workers (existing TanStack Start Worker).
2. **Database:** an independently managed PostgreSQL provider, not Supabase.
3. **Connectivity:** Cloudflare Hyperdrive between Workers and the PostgreSQL provider.
4. **ORM/data access:** a Workers-compatible PostgreSQL driver and a single maintained schema/migration source.
5. **Authentication:** replace Supabase Auth with a separately selected, self-managed auth implementation only after a Workers compatibility spike. Do not write custom password hashing/session crypto from scratch.
6. **File storage:** inventory existing Storage usage; if needed, migrate objects and metadata to Cloudflare R2 with access controls.
7. **Realtime:** inventory subscriptions/channels; replace with Durable Objects/WebSockets or another suitable mechanism only where actually used.

Cloudflare D1 is not the default target for this migration. The current system is PostgreSQL-heavy and uses PostgreSQL RLS, PL/pgSQL functions, triggers, and constraints. Moving to SQLite/D1 would increase the semantic rewrite and security-validation burden.

## Migration phases and exit gates

### Phase 0 — Inventory (in progress)
- Enumerate every Supabase SDK import and direct database, RPC, auth, storage, and realtime use.
- Inventory RLS policies, grants, views, triggers, extensions, RPC functions, auth hooks, Edge Functions, scheduled jobs, and storage buckets.
- Classify each feature as: migrate, replace, remove only after proof of non-use.
- Reconcile repository migrations with the actual live schema and migration history.

**Exit gate:** a complete dependency map and table/function/policy inventory with no unexplained production dependencies.

### Phase 1 — Target infrastructure and compatibility spike
- Select and provision the independent PostgreSQL provider (cost and account access require owner approval).
- Verify Workers-to-PostgreSQL connectivity through Hyperdrive.
- Prove transactions, numeric precision, UUIDs, JSONB, required extensions, and migration tooling.
- Prove the replacement auth/session model on Cloudflare Workers.
- Keep all production traffic on Supabase.

**Exit gate:** repeatable staging deployment, connectivity tests, auth integration tests, and documented restore/backup procedure.

### Phase 2 — Schema and data migration
- Build a canonical schema from the live database, not from assumptions.
- Migrate schema, indexes, constraints, triggers, functions, and authorization policies.
- Copy data with stable IDs and deterministic ordering.
- Reconcile row counts, foreign keys, financial totals, inventory balances, subscription state, and audit history.
- Run read-only shadow comparisons against production.

**Exit gate:** zero unexplained data mismatches and passing tenant-isolation/security tests.

### Phase 3 — Backend and auth replacement
- Introduce provider-neutral repositories/services.
- Move business operations into server-side APIs with explicit tenant and role checks.
- Replace the two Supabase Edge Functions.
- Replace Supabase Auth and update token/session validation, recovery, sign-in, and user administration.
- Remove browser access to privileged database operations.

**Exit gate:** all critical workflows pass integration and authorization tests without Supabase.

### Phase 4 — Controlled cutover
- Take a verified backup and define a rollback point.
- Freeze writes briefly or use a proven change-data-capture/delta-sync approach.
- Reconcile final deltas, switch traffic, monitor errors and business invariants.
- Keep the old Supabase project intact and read-only during the rollback window.

**Exit gate:** production smoke tests, financial/inventory reconciliation, tenant-isolation checks, and a successful rollback rehearsal.

### Phase 5 — Decommission Supabase
Only after the new system has operated reliably through an agreed observation period:
- Remove Supabase runtime dependencies and secrets.
- Disable old Edge Functions and Auth flows.
- Retain legally/operationally required exports and backups.
- Close the Supabase project only after explicit owner approval.

## Repository guardrails

- Do not edit or replay supabase/migrations or drizzle/ as part of discovery. The project-level AGENTS.md marks those areas as Lovable-managed.
- Do not edit generated Supabase client/type files directly.
- Do not expose service-role or database credentials in browser bundles or Git history.
- Do not change the current production Worker, Supabase project, production secrets, or production data during the migration build.
- Keep the old production path operational until all cutover exit gates pass.

## Immediate next engineering tasks

1. Build a machine-readable dependency inventory from the full repository.
2. Inspect every active server function and route that touches Supabase.
3. Inspect storage/realtime usage and auth-dependent flows.
4. Choose the independent PostgreSQL provider and replacement auth model with the owner.
5. Create a staging-only database and Worker binding after cost approval.
