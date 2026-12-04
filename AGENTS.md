## Project rules
- All business tables key on `tenant_id` with composite `(child_id, tenant_id)` foreign keys, and RLS uses `has_module`/`can_write` from `memberships`; never add a parallel `businesses`/profile-role model.
- Stock is an append-only signed ledger (`inventory_movements`) with current stock derived in `v_ingredient_stock`; corrections are new adjustment rows so history stays auditable.
- App sections live under `/app/*` as one route file each, rendered inside the sidebar layout in `_authenticated/app.tsx`; the sidebar list comes only from `src/lib/nav.ts`.
- GitHub is the source of truth for application code. Cloudflare Workers is the application runtime/deployment platform. Supabase is the database and authentication platform.
- Schema changes must be represented by reviewed SQL migrations in `supabase/migrations/`; never make destructive production changes without a verified migration and backup/rollback plan.
- Never commit secrets, service-role keys, or production credentials. Use environment variables and Cloudflare/Supabase secret stores.
