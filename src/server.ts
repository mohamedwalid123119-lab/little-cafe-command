import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { buildOwnerReportText, buildShiftReportText, buildStocktakeReportText, fitTelegramMessage, type OwnerReportPayload } from "./lib/owner-report";
import { deriveWebhookSecret } from "./lib/telegram-auth";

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
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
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
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is not set");
  return { url, key };
}

async function serviceRpc<T = unknown>(env: ReportEnv, fn: string, body: unknown): Promise<T> {
  const { url, key } = supabaseBase(env);
  const response = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: key },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${fn} failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

// A secret pasted into a dashboard can carry a trailing newline or a wrapping
// pair of quotes. Either one changes the hash the database checks against and the
// token Telegram receives, and the reports then fail silently. Trim it once here,
// so a paste slip cannot stop the reports.
function cleanSecret(value: string | undefined): string {
  let secret = (value ?? "").trim();
  if (secret.length > 1) {
    const first = secret.charAt(0);
    const last = secret.charAt(secret.length - 1);
    if ((first === '"' || first === "'") && last === first) secret = secret.slice(1, -1).trim();
  }
  return secret;
}

// The bot answers /start <code> and nothing else; the code is the only thing that
// can bind a chat to a tenant.
async function handleTelegramWebhook(request: Request, env: ReportEnv): Promise<Response> {
  const token = cleanSecret(env.TELEGRAM_BOT_TOKEN);
  // The secret is derived from the token, so there is nothing else to store.
  const expected = token ? await deriveWebhookSecret(token) : null;
  const provided =
    new URL(request.url).searchParams.get("secret") ??
    request.headers.get("x-telegram-bot-api-secret-token");
  if (!expected || provided !== expected) return new Response("forbidden", { status: 403 });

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
    await serviceRpc(env, "telegram_bind_chat", { _token: token, _code: match[1], _chat_id: chatId });
    await sendTelegram(token, chatId, "تم ربط الشات بتقرير الكافيه اليومي. هيوصلك كل يوم في الميعاد اللي محدد في الإعدادات.");
  } catch (error) {
    console.error(error);
    await sendTelegram(token, chatId, "الكود غير صحيح أو مستخدم قبل كده. خد كود جديد من الإعدادات.");
  }
  return new Response("ok");
}

type ShiftPayload = {
  opened_at: string;
  closed_at: string;
  opening_balance: number | null;
  expected_balance: number | null;
  closing_balance: number | null;
  orders_count: number;
  sales: number;
  cash_sales: number;
  card_sales: number;
  wallet_sales: number;
};

type StocktakePayload = {
  branch_name?: string;
  submitted_at: string;
  items_count: number;
  variance_items: number;
  expected_value: number;
  counted_value: number;
  variance_value: number;
};

type DueReportRow = {
  kind?: string;
  outbox_id?: string;
  payload?: ShiftPayload | StocktakePayload;
  timezone?: string;
  tenant_id: string;
  chat_id: number | string;
  cafe_name: string;
  currency: string;
  today: string;
  orders_count: number;
  net_sales: number;
  fifo_cogs: number | null;
  gross_profit: number | null;
  net_profit: number | null;
  uncosted_items: number;
  expenses_total: number | null;
  refunds_amount: number | null;
  refunds_count: number | null;
};

// Hourly tick. The database decides who is due, in each tenant's own timezone, and
// only hands over a tenant whose report has not gone out today. It marks the day
// sent only after Telegram accepts the message, so a failed send is retried.
async function sendDueOwnerReports(env: ReportEnv): Promise<void> {
  const token = cleanSecret(env.TELEGRAM_BOT_TOKEN);
  if (!token) return;

  const rows = await serviceRpc<DueReportRow[]>(env, "telegram_due_reports", { _token: token });

  for (const row of rows) {
    try {
      if (row.kind === "stocktake") {
        const take = row.payload as StocktakePayload | undefined;
        if (!take) continue;
        const text = fitTelegramMessage(
          buildStocktakeReportText({
            cafeName: row.cafe_name ?? "CAFE OS",
            currency: row.currency ?? "EGP",
            branchName: take.branch_name ?? "",
            submittedAt: take.submitted_at,
            timeZone: row.timezone ?? "Africa/Cairo",
            itemsCount: Number(take.items_count ?? 0),
            varianceItems: Number(take.variance_items ?? 0),
            expectedValue: Number(take.expected_value ?? 0),
            countedValue: Number(take.counted_value ?? 0),
            varianceValue: Number(take.variance_value ?? 0),
          }),
        );
        const takeSent = await sendTelegram(token, row.chat_id, text);
        if (takeSent && row.outbox_id) {
          await serviceRpc(env, "telegram_mark_outbox_sent", { _token: token, _id: row.outbox_id });
        }
        continue;
      }

      if (row.kind === "shift") {
        const shift = row.payload as ShiftPayload | undefined;
        if (!shift) continue;
        const text = fitTelegramMessage(
          buildShiftReportText({
            cafeName: row.cafe_name ?? "CAFE OS",
            currency: row.currency ?? "EGP",
            timeZone: row.timezone ?? "Africa/Cairo",
            openedAt: shift.opened_at,
            closedAt: shift.closed_at,
            ordersCount: Number(shift.orders_count ?? 0),
            sales: Number(shift.sales ?? 0),
            cashSales: Number(shift.cash_sales ?? 0),
            cardSales: Number(shift.card_sales ?? 0),
            walletSales: Number(shift.wallet_sales ?? 0),
            openingBalance: Number(shift.opening_balance ?? 0),
            expectedBalance: shift.expected_balance == null ? null : Number(shift.expected_balance),
            closingBalance: shift.closing_balance == null ? null : Number(shift.closing_balance),
          }),
        );
        const shiftSent = await sendTelegram(token, row.chat_id, text);
        if (shiftSent && row.outbox_id) {
          await serviceRpc(env, "telegram_mark_outbox_sent", { _token: token, _id: row.outbox_id });
        }
        continue;
      }

      const payload: OwnerReportPayload = {
        cafeName: row.cafe_name ?? "CAFE OS",
        currency: row.currency ?? "EGP",
        from: row.today,
        to: row.today,
        ordersCount: Number(row.orders_count ?? 0),
        totalSales: Number(row.net_sales ?? 0),
        netSales: Number(row.net_sales ?? 0),
        fifoCogs: row.fifo_cogs ?? null,
        grossProfit: row.gross_profit ?? null,
        netProfit: row.net_profit ?? null,
        uncostedItems: Number(row.uncosted_items ?? 0),
        expensesTotal: row.expenses_total ?? null,
        refundsAmount: row.refunds_amount ?? null,
        refundsCount: row.refunds_count ?? null,
        topItems: [],
      };

      const text = fitTelegramMessage(buildOwnerReportText(payload));
      const sent = await sendTelegram(token, row.chat_id, text);
      if (sent) {
        await serviceRpc(env, "telegram_mark_sent", {
          _token: token,
          _tenant: row.tenant_id,
          _day: row.today,
        });
      }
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
    // Temporary probe: tells us whether this Worker holds a Supabase service-role
    // secret, without revealing any value. Removed as soon as it has answered.
    if (path === "/api/env-probe") {
      const scope = env as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          serviceRole: Boolean(scope.SUPABASE_SERVICE_ROLE_KEY),
          supabaseUrl: Boolean(scope.SUPABASE_URL),
          publishable: Boolean(scope.SUPABASE_PUBLISHABLE_KEY),
        }),
        { headers: { "content-type": "application/json", "cache-control": "no-store" } },
      );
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
