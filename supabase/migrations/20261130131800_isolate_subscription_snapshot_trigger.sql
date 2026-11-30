-- The subscription snapshot trigger is internal and must not be callable through the public API.
ALTER FUNCTION public.capture_subscription_plan_snapshot() SET SCHEMA private;
REVOKE ALL ON FUNCTION private.capture_subscription_plan_snapshot() FROM PUBLIC,anon,authenticated;
