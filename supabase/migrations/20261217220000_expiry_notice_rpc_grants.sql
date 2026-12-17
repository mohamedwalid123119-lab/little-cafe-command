-- The Worker calls these RPCs with the publishable key, not a service key, so the
-- database roles behind it need EXECUTE. The token check inside each function is
-- what authorizes the call — the same shape as telegram_pending_signups.

grant execute on function public.telegram_pending_expiry_notices(text) to anon, authenticated;
grant execute on function public.telegram_mark_expiry_notice_sent(text, uuid, boolean, bigint, text) to anon, authenticated;
