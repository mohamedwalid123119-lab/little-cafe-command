-- Allow signed expense reversals for received purchase cancellation.
-- Original expenses remain positive; linked reversal entries must be negative.
ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_amount_check1;

ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_amount_sign_check;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_amount_sign_check
  CHECK (
    (reversal_of IS NOT NULL AND amount < 0)
    OR (reversal_of IS NULL AND (
      amount > 0
      OR (category = 'مرتجع مشتريات' AND amount < 0)
    ))
  );

