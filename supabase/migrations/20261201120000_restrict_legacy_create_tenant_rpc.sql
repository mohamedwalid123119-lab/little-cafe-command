-- The legacy create_tenant RPC is not used by the current onboarding flow.
-- It exposes the internal _is_demo flag to every authenticated caller.
-- Keep tenant creation on the validated create_cafe onboarding path.
REVOKE ALL ON FUNCTION public.create_tenant(text, text, text, text, boolean)
FROM PUBLIC, anon, authenticated;
