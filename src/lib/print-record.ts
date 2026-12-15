import { supabase } from "@/integrations/supabase/client";

export type CafePrintRecordKind = "receipt" | "customer_bill" | "barista_ticket" | "shisha_ticket";

/**
 * The print record is written by record_order_print, which only the authenticated
 * role may execute. A tab that has lost its session sends the call with no user
 * token, PostgREST answers as anon, and the audit row is never written.
 */
async function refreshPrintSession(): Promise<boolean> {
  try {
    const { data, error } = await supabase.auth.refreshSession();
    if (error) {
      console.warn("[print] session refresh failed:", error.message);
      return false;
    }
    return Boolean(data.session?.access_token);
  } catch (error) {
    console.warn("[print] session refresh threw:", error);
    return false;
  }
}

/**
 * Make sure the next request carries the user's token: keep a session that is
 * still good, refresh one that is missing or about to expire.
 */
export async function ensurePrintSession(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    if (session?.access_token && (session.expires_at ?? 0) * 1000 > Date.now() + 60_000) return true;
  } catch (error) {
    console.warn("[print] reading the session failed:", error);
  }
  return refreshPrintSession();
}

/**
 * Record a print request in the order audit trail and return the print count.
 * Returns null when it could not be recorded. It never throws and never blocks:
 * the paper has already gone out, so the audit trail must stay quiet.
 */
export async function recordOrderPrint(
  orderId: string,
  kind: CafePrintRecordKind,
  round?: number | null,
): Promise<number | null> {
  // One guest bill now carries several rounds, so the claim is per round: the
  // second round on the same ticket must print once, like the first did.
  const call = () =>
    (supabase as unknown as {
      rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
    }).rpc("record_order_print", { _order: orderId, _print_kind: kind, _round: round ?? null });

  try {
    await ensurePrintSession();
    let response = await call();
    if (response.error) {
      // A refused call is usually a session that went missing between the check
      // and the request. Refresh once and retry before giving up on the record.
      if (await refreshPrintSession()) response = await call();
    }
    if (response.error) {
      console.warn("[print] print request not recorded:", response.error.message);
      return null;
    }
    return Number(response.data ?? 0);
  } catch (error) {
    console.warn("[print] print request not recorded:", error);
    return null;
  }
}
