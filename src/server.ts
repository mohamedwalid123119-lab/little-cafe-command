import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { buildOwnerReportText, fitTelegramMessage, type OwnerReportPayload } from "./lib/owner-report";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}


type ReportEnv = {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
};

const TELEGRAM_API = "https://api.telegram.org";

async function sendTelegram(token: string, chatId: number | string, text: string): Promise<boolean> {
  const response = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!response.ok) {
    console.error("telegram send failed", response.status, await response.text());
  }
  return response.ok;
}

function supabaseBase(env: ReportEnv): { url: string; key: string } {
  const url = env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set");
  return { url, key };
}

async function serviceRpc<T = unknown>(env: ReportEnv, fn: string, body: unknown): Promise<T> {
  const { url, key } = supabaseBase(env);
  const response = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: key, authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${fn} failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

async function serviceSelect<T>(env: ReportEnv, path: string): Promise<T> {
  const { url, key } = supabaseBase(env);
  const response = await fetch(`${url}/rest/v1/${path}`, {
    headers: { apikey: key, authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error(`select ${path} failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

async function serviceUpdate(env: ReportEnv, path: string, body: unknown): Promise<void> {
  const { url, key } = supabaseBase(env);
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", apikey: key, authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`update ${path} failed: ${response.status} ${await response.text()}`);
}

// The bot answers /start <code> and nothing else; the code is the only thing that
// can bind a chat to a tenant.
async function handleTelegramWebhook(request: Request, env: ReportEnv): Promise<Response> {
  const expected = env.TELEGRAM_WEBHOOK_SECRET;
  const provided = new URL(request.url).searchParams.get("secret");
  if (!expected || provided !== expected) return new Response("forbidden", { status: 403 });

  const token = env.TELEGRAM_BOT_TOKEN;
  const update = (await request.json().catch(() => null)) as
    | { message?: { chat?: { id?: number }; text?: string } }
    | null;
  const chatId = update?.message?.chat?.id;
  const text = String(update?.message?.text ?? "");
  if (!chatId || !token) return new Response("ok");

  const match = text.match(/^\/start(?:@\w+)?\s+([A-Za-z0-9]+)/);
  if (!match) {
    await sendTelegram(token, chatId, "افتح CAFE OS، الإعدادات، تقرير المالك، واضغط ربط تليجرام، وبعدها ابعت الكود هنا.");
    return new Response("ok");
  }

  try {
    await serviceRpc(env, "bind_telegram_chat", { _code: match[1], _chat_id: chatId });
    await sendTelegram(token, chatId, "تم ربط الشات بتقرير الكافيه اليومي. هيوصلك كل يوم في الميعاد اللي محدد في الإعدادات.");
  } catch (error) {
    console.error(error);
    await sendTelegram(token, chatId, "الكود غير صحيح أو مستخدم قبل كده. خد كود جديد من الإعدادات.");
  }
  return new Response("ok");
}

type ReportSettingsRow = {
  tenant_id: string;
  channel: "email" | "telegram" | "both";
  email: string | null;
  telegram_chat_id: number | null;
  send_hour: number;
  last_sent_on: string | null;
  tenants?: { name?: string; currency?: string; timezone?: string } | null;
};

function hourIn(timezone: string | undefined, now: Date): number {
  try {
    const formatted = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || "Africa/Cairo",
      hour: "2-digit",
      hour12: false,
    }).format(now);
    return Number(formatted);
  } catch {
    return now.getUTCHours();
  }
}

function dayIn(timezone: string | undefined, now: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

// Hourly tick. A tenant gets its report once a day, in its own timezone, and only
// once: last_sent_on is checked before sending and written after.
async function sendDueOwnerReports(env: ReportEnv, now = new Date()): Promise<void> {
  const rows = await serviceSelect<ReportSettingsRow[]>(
    env,
    "tenant_report_settings?select=tenant_id,channel,email,telegram_chat_id,send_hour,last_sent_on,tenants(name,currency,timezone)&enabled=eq.true",
  );

  for (const row of rows) {
    const timezone = row.tenants?.timezone ?? "Africa/Cairo";
    if (hourIn(timezone, now) !== row.send_hour) continue;
    const today = dayIn(timezone, now);
    if (row.last_sent_on === today) continue;

    try {
      const report = await serviceRpc<{
        sales?: { orders_count?: number; total_sales?: number; net_sales?: number };
        costs?: { fifo_cogs?: number; uncosted_items?: number };
        profit?: { gross_profit?: number | null; net_profit?: number | null };
        expenses?: { total?: number };
      }>(env, "detailed_profit_report", {
        _tenant: row.tenant_id,
        _branch: null,
        _from: today,
        _to: today,
        _cash_session: null,
      });

      const refunds = await serviceRpc<{ count?: number; amount?: number } | null>(env, "refunds_summary", {
        _tenant: row.tenant_id,
        _branch: null,
        _from: today,
        _to: today,
      }).catch(() => null);

      const payload: OwnerReportPayload = {
        cafeName: row.tenants?.name ?? "CAFE OS",
        currency: row.tenants?.currency ?? "EGP",
        from: today,
        to: today,
        ordersCount: Number(report?.sales?.orders_count ?? 0),
        totalSales: Number(report?.sales?.total_sales ?? 0),
        netSales: Number(report?.sales?.net_sales ?? 0),
        fifoCogs: report?.costs?.fifo_cogs ?? null,
        grossProfit: report?.profit?.gross_profit ?? null,
        netProfit: report?.profit?.net_profit ?? null,
        uncostedItems: Number(report?.costs?.uncosted_items ?? 0),
        expensesTotal: report?.expenses?.total ?? null,
        refundsAmount: refunds?.amount ?? null,
        refundsCount: refunds?.count ?? null,
        topItems: [],
      };

      const text = fitTelegramMessage(buildOwnerReportText(payload));

      if ((row.channel === "telegram" || row.channel === "both") && row.telegram_chat_id && env.TELEGRAM_BOT_TOKEN) {
        await sendTelegram(env.TELEGRAM_BOT_TOKEN, row.telegram_chat_id, text);
      }

      // Email is not wired yet: no provider and no verified sending domain.
      await serviceUpdate(env, `tenant_report_settings?tenant_id=eq.${row.tenant_id}`, { last_sent_on: today });
    } catch (error) {
      console.error("daily owner report failed", row.tenant_id, error);
    }
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  async scheduled(_event: unknown, env: unknown, ctx: unknown) {
    const waitUntil = (ctx as { waitUntil?: (p: Promise<unknown>) => void } | undefined)?.waitUntil;
    const work = sendDueOwnerReports(env as ReportEnv).catch((error) => console.error(error));
    if (waitUntil) waitUntil(work);
    else await work;
  },

  async fetch(request: Request, env: unknown, ctx: unknown) {
    const path = new URL(request.url).pathname;
    if (path === "/api/telegram/webhook") {
      if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
      return handleTelegramWebhook(request, env as ReportEnv);
    }
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
