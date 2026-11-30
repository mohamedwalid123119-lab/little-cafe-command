-- Platform administration: plan metadata and explicit tenant suspension state.
-- Additive only: existing tenant, subscription, order and inventory data is preserved.

ALTER TYPE public.subscription_status ADD VALUE IF NOT EXISTS 'paused';

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS price_egp numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS billing_period_days integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS grace_period_days integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_products integer,
  ADD COLUMN IF NOT EXISTS max_orders_per_month integer,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.subscription_plans
SET price_egp = price_monthly_egp,
    billing_period_days = 30
WHERE price_egp = 0 AND price_monthly_egp > 0;

ALTER TABLE public.subscription_plans
  DROP CONSTRAINT IF EXISTS subscription_plans_billing_period_days_check,
  ADD CONSTRAINT subscription_plans_billing_period_days_check
    CHECK (billing_period_days BETWEEN 1 AND 3650),
  DROP CONSTRAINT IF EXISTS subscription_plans_price_egp_check,
  ADD CONSTRAINT subscription_plans_price_egp_check
    CHECK (price_egp >= 0),
  DROP CONSTRAINT IF EXISTS subscription_plans_grace_period_days_check,
  ADD CONSTRAINT subscription_plans_grace_period_days_check
    CHECK (grace_period_days BETWEEN 0 AND 365);

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS billing_period_days integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS custom_price_egp numeric(12,2),
  ADD COLUMN IF NOT EXISTS paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS pause_reason text,
  ADD COLUMN IF NOT EXISTS grace_period_ends_at timestamptz;

ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_billing_period_days_check,
  ADD CONSTRAINT subscriptions_billing_period_days_check
    CHECK (billing_period_days BETWEEN 1 AND 3650),
  DROP CONSTRAINT IF EXISTS subscriptions_custom_price_egp_check,
  ADD CONSTRAINT subscriptions_custom_price_egp_check
    CHECK (custom_price_egp IS NULL OR custom_price_egp >= 0);

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS admin_suspended_at timestamptz,
  ADD COLUMN IF NOT EXISTS admin_suspended_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_suspension_reason text;

CREATE INDEX IF NOT EXISTS subscriptions_tenant_created_idx
  ON public.subscriptions (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS subscription_history_tenant_created_idx
  ON public.subscription_history (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_created_at_desc_idx
  ON public.audit_logs (created_at DESC);
