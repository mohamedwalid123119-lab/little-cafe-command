-- Cash movement ledger is append-only for all API roles.
REVOKE ALL ON TABLE public.cash_movements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.cash_movements TO authenticated;
