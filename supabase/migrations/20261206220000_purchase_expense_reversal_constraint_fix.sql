-- Allow negative expense amounts only for an auditable reversal linked to its original expense.
-- Ordinary expenses must remain positive; a reversal must be negative and reference its source.
ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_amount_check1;

ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_amount_sign_check;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_amount_sign_check
  CHECK (
    (reversal_of IS NULL AND amount > 0)
    OR
    (reversal_of IS NOT NULL AND amount < 0)
  );
