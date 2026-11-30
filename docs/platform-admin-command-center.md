# CAFE OS — Platform Command Center

## Product objective

Provide the platform owner with one secure, responsive control plane for operating the CAFE OS SaaS business across all tenant cafes. This is a separate platform-admin surface, not an extension of an individual cafe owner's dashboard.

## Information architecture

1. **Overview**
   - Total tenants, active tenants, trials, suspended/expired accounts, and accounts requiring attention.
   - New tenant registrations by period.
   - Subscription status distribution.
   - Revenue metrics must distinguish collected cash from estimated recurring revenue. Never label plan-price projections as collected revenue.
2. **Cafe directory**
   - Search by cafe name, phone, city, tenant ID; filter by account and subscription status.
   - Cafe profile: registration date, first subscription record, subscription timeline, current plan, period start/end, branches, staff count, account state, last operational activity.
   - Cafe detail should be the entry point to a future audited support session.
3. **Subscription management**
   - Exact start and end dates, not fixed-duration-only plans.
   - Quick presets: 30 days, 6 months, 1 year, 3 years; plus arbitrary custom dates.
   - Grant free access, paid access, renew, extend, shorten, suspend, reactivate, cancel, and change plan/features.
   - Preserve every historical period. Distinguish trial/free periods from paid periods.
   - Calculate remaining days and cumulative paid/free/active time from actual period history, not from account creation date.
   - Require a reason for manual overrides.
4. **Platform analytics**
   - Cafe rankings by gross/net sales, order count, average order value, active days, and recent activity.
   - Highest/lowest sales and most/least active cafes for selectable periods.
   - Exclude demo, suspended, and newly onboarded tenants where appropriate; expose filters and comparison definitions.
   - Retention, churn, trial-to-paid conversion, renewal rate, MRR/ARR estimate, ARPA, and cohort analysis.
   - Show a clear unavailable state whenever required source data or permission is missing.
5. **Tenant support**
   - Enter a cafe through a time-limited support session, never by impersonating the owner's credentials.
   - Read-only by default; elevated write access must be explicit, narrowly scoped, and time-bounded.
   - Persistent visible support-mode banner and an immediate return-to-admin action.
   - Log session start/end, tenant, scope, reason, and every action.
6. **Platform configuration**
   - Manage plans, prices, feature entitlements, branch/user limits, and plan availability.
   - Manage platform staff roles (platform admin/support) separately from cafe memberships.
7. **Audit and operations**
   - Private platform audit log with actor, timestamp, target tenant, action, reason, and before/after values.
   - Cafe owners must not see platform-admin identity or internal admin audit details in their cafe activity feed.
   - System health, background jobs, integration status, error rates, and support queue belong in later operational modules.

## Commercial and financial center (implemented incrementally)

- Platform plan editor uses a live feature catalog. Feature display labels, descriptions, categories, availability, and ordering are editable; technical feature keys remain stable after creation because they are referenced by plan entitlements and runtime checks.
- Platform promotion records support percentage/fixed discounts, validity windows, optional plan restrictions, and maximum issued uses. A valid code can be applied when a platform admin issues an invoice; automatic customer self-checkout redemption is not yet integrated.
- Platform billing records preserve invoice number, tenant, optional subscription, subtotal, discount, net amount, status, payment method, reference, due date, and paid date. These are manually recorded platform billing entries; they are not a payment gateway or bank reconciliation.
- Platform expenses are separately recorded with date, category, vendor, amount, payment method, reference, and recurring flag. The recurring flag is descriptive only; it does not schedule or create future expenses.
- Financial summary totals are aggregated in PostgreSQL across all matching records, not calculated only from the latest ledger page. “Recorded net” means recorded collections minus recorded expenses; it is not audited accounting profit unless all revenue and expenses are entered.
- Privileged commercial writes are exposed through SECURITY INVOKER public RPC wrappers that delegate to role-checked SECURITY DEFINER functions in the non-exposed private schema. Every mutation records before/after state in the platform audit log.
- Each subscription stores a snapshot of plan price, limits, trial/grace settings, and feature entitlements. Editing a plan does not rewrite current subscribers. New subscriptions, plan changes, and renewals capture the current plan; an existing subscriber can also receive an explicit, reason-required, audited snapshot refresh from the subscription editor.

## Interaction and visual standards

- Premium dark visual language with restrained black/charcoal surfaces and warm gold accents; provide a complete light theme.
- Arabic and English language switch with correct RTL/LTR layout, persisted preference, and localized dates/numbers/currency.
- Responsive navigation and tables for phone, tablet, and desktop.
- Global search, status filters, clear loading/empty/error states, refresh actions, and confirmation for destructive changes.
- Use consistent status labels and distinguish informational, warning, and destructive actions.
- Do not display fake metrics or imply that a disabled control has performed an action.

## Security architecture (mandatory)

- The UI is not an authorization boundary. Every privileged operation must be authorized server-side against the authenticated user's platform_admin role.
- Never ship the Supabase service-role/secret key to the browser.
- Do not use browser-side direct writes to bypass current RLS.
- Keep cafe operational data isolated by tenant. Add only narrowly scoped platform reporting access for aggregate/read-only analytics.
- Use an append-only private platform audit trail. Store actor, target tenant, action, reason, timestamps, and before/after state.
- Do not leak platform audit entries into tenant-visible audit feeds.
- Support access must be explicit, time-bounded, revocable, scoped, and visibly indicated inside the tenant workspace.
- Sensitive actions should require confirmation and, where appropriate, re-authentication.

## Delivery phases

### Phase A — Admin experience
- Responsive command-center layout, overview, cafe directory, subscription overview, activity view.
- Arabic/English and dark/light preferences on /admin.
- Honest data states for metrics not yet available under current database permissions.

### Phase B — Secure subscription operations
- Server-side admin service/RPC with role checks.
- Arbitrary start/end dates, free grants, renewals, plan changes, suspend/reactivate.
- Private audit events and preserved subscription-period history.
- Automated tests for unauthorized access, invalid dates, overlapping periods, and audit completeness.

### Phase C — Platform analytics
- Narrow read-only aggregate access for cross-tenant sales and activity.
- Ranking by sales/activity, date-range comparisons, retention and subscription KPIs.
- Verify calculations against source orders and exclude cancelled/voided transactions correctly.

### Phase D — Support access and platform operations
- Time-boxed support sessions, read-only by default, visible banner, return action, full audit.
- Platform user/role management, tenant feature controls, system health and support operations.

## Acceptance criteria

- A non-platform user cannot load platform data or invoke privileged actions.
- A platform admin can find a cafe and inspect its complete subscription timeline.
- Manual subscription changes use exact dates and preserve historical records.
- Free access is distinguishable from paid access and never counted as collected revenue.
- Cafe owners do not see platform-admin identity or internal admin audit events.
- Sales rankings are based on verified order aggregates, not login counts or estimates.
- Arabic/English switching updates language, direction, and localized formatting throughout /admin.
- Theme selection persists across reloads and works on mobile and desktop.
- Every sensitive operation has a server-side authorization check and private audit record.
