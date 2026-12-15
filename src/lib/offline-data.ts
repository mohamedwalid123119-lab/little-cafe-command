// The screens with no connection.
//
// Every read the app makes goes through the Supabase client's own fetch. That is
// the one place where a screen's data can be answered from the last good answer
// instead of failing, and where a write that cannot work can say so plainly
// instead of hanging or half-saving.

import { CACHE_STORE, getRecord, putRecord } from "./offline-store";

const SNAPSHOT_PREFIX = "snap:";
const LAST_GOOD_KEY = "cafeos-offline-last-good-at";

/**
 * The reads that travel as RPC calls rather than as plain selects. Everything
 * else that is not a GET is a write, and a write with no connection is refused.
 */
const READ_RPCS = new Set([
  "dashboard_overview",
  "detailed_profit_report",
  "get_my_tenant_access_state",
  "get_public_menu",
  "list_public_menu_tokens",
  "open_shift_tables",
  "platform_admin_financial_summary",
  "platform_admin_list_audit_events",
  "platform_admin_list_platform_staff",
  "platform_admin_list_subscriptions",
  "platform_admin_list_tenant_members",
  "platform_admin_list_tenants",
  "platform_admin_overview_summary",
  "platform_admin_sales_analytics",
  "platform_support_list_audit_events",
  "platform_support_list_tenants",
  "platform_support_overview_summary",
  "preview_purchase_invoice_line_correction",
  "refunds_summary",
  "shift_summary",
]);

export const OFFLINE_WRITE_MESSAGE =
  "مفيش نت دلوقتي، فالتعديل ده مش هيتم. جرّب تاني أول ما الاتصال يرجع.";
export const OFFLINE_READ_MESSAGE =
  "مفيش نت، والشاشة دي معندهاش نسخة محفوظة على الجهاز. افتحها مرة والنت شغال وهتشتغل أوفلاين بعدها.";

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** When the app last got fresh data, so a stale screen can say how stale it is. */
export function lastGoodAt(): string | null {
  try {
    return window.localStorage.getItem(LAST_GOOD_KEY);
  } catch {
    return null;
  }
}

function markGood(): void {
  try {
    window.localStorage.setItem(LAST_GOOD_KEY, new Date().toISOString());
  } catch {
    // A browser that refuses the write still keeps working.
  }
}

type ReadRequest = { read: boolean; key: string };

function classify(url: string, method: string, body: string | null): ReadRequest {
  const key = `${method} ${url}${body ? ` ${body}` : ""}`;
  if (method === "GET") return { read: true, key };
  if (method === "POST" && url.includes("/rest/v1/rpc/")) {
    const name = url.split("/rest/v1/rpc/")[1]?.split("?")[0] ?? "";
    return { read: READ_RPCS.has(name), key };
  }
  return { read: false, key };
}

function jsonResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestParts(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : null;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? init.body : null;
  return { url, method, body };
}

/**
 * Wraps a fetch so that, with no connection, a read answers from the last good
 * snapshot of that exact request and a write is refused in plain Arabic. Online
 * it behaves exactly as before, and quietly keeps the answer for the next time
 * the line is down.
 */
export function withOfflineData(baseFetch: typeof fetch, publicUrl: string): typeof fetch {
  if (typeof window === "undefined") return baseFetch;
  const root = publicUrl.replace(/\/+$/, "");
  return async (input, init) => {
    const { url, method, body } = requestParts(input, init);

    if (!url.startsWith(`${root}/`)) return baseFetch(input, init);
    // Auth and functions are never cached: a stale token or a stale function
    // answer is worse than an honest failure.
    if (url.includes("/auth/v1/") || url.includes("/functions/v1/")) {
      if (!isOffline()) return baseFetch(input, init);
      return jsonResponse(JSON.stringify({ message: OFFLINE_READ_MESSAGE }), 503);
    }

    const { read, key } = classify(url, method, body);
    const snapshotKey = `${SNAPSHOT_PREFIX}${key}`;

    if (!isOffline()) {
      const response = await baseFetch(input, init);
      if (read && response.ok) {
        try {
          const copy = response.clone();
          const text = await copy.text();
          await putRecord(CACHE_STORE, text, snapshotKey);
          markGood();
        } catch {
          // Keeping the answer is a bonus; it must never break the request.
        }
      }
      return response;
    }

    if (!read) {
      // Nothing is sent, so nothing can be half-saved.
      return jsonResponse(JSON.stringify({ message: OFFLINE_WRITE_MESSAGE, code: "offline_write" }), 503);
    }

    try {
      const kept = await getRecord<string>(CACHE_STORE, snapshotKey);
      if (typeof kept === "string") {
        return new Response(kept, { status: 200, headers: { "Content-Type": "application/json" } });
      }
    } catch {
      // Fall through to the honest error.
    }
    return jsonResponse(JSON.stringify({ message: OFFLINE_READ_MESSAGE, code: "offline_read" }), 503);
  };
}
