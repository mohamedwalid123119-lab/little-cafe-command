import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import {
  buildOwnerReportText,
  buildShiftReportText,
  buildStocktakeReportText,
  fitTelegramMessage,
  splitTelegramMessage,
  type OwnerReportPayload,
} from "./lib/owner-report";
import { buildSignupNotificationText, PLATFORM_OWNER_CHAT_ID } from "./lib/platform-signup";
import { buildExpiryNoticeText, type ExpiryNotice } from "./lib/platform-expiry";
import { needsPlatformCopy } from "./lib/platform-chat";
import { deriveWebhookSecret } from "./lib/telegram-auth";
import {
  sendToDevice,
  signingKeyFor,
  type PushDevice,
  type PushMessage,
  type Vapid,
} from "./lib/web-push";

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

type SentMessage = { ok: boolean; messageId: number | null };

async function sendTelegram(
  token: string,
  chatId: number | string,
  text: string,
): Promise<SentMessage> {
  const response = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!response.ok) {
    console.error("telegram send failed", response.status, await response.text());
    return { ok: false, messageId: null };
  }
  const answer = (await response.json().catch(() => null)) as {
    result?: { message_id?: number };
  } | null;
  return { ok: true, messageId: answer?.result?.message_id ?? null };
}

/** One queued new-cafe notice, as the database hands it over. */
type PendingSignup = {
  tenant_id: string;
  tenant_name: string;
  owner_email?: string | null;
  owner_phone?: string | null;
  signed_up_at: string;
  attempts?: number;
};

/**
 * Tells the platform owner that a cafe signed itself up: name, owner email and
 * phone, the time, and one tap into that tenant in Super Admin.
 *
 * The database queued the notice when the tenant row was written, so this only
 * sends what is still unsent and marks it: calling it twice never sends a notice
 * twice, and a failed send stays queued for the next run. It goes to the platform
 * owner's own chat constant, never to a tenant's report chats, because it is a
 * platform notice rather than a cafe's report.
 */
async function sendPendingSignupNotifications(
  env: ReportEnv,
  onlyTenant?: string,
): Promise<number> {
  const token = cleanSecret(env.TELEGRAM_BOT_TOKEN);
  if (!token) return 0;

  const rows = await serviceRpc<PendingSignup[]>(env, "telegram_pending_signups", {
    _token: token,
    _tenant: onlyTenant ?? null,
  });

  let sent = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const text = fitTelegramMessage(
      buildSignupNotificationText({
        tenantId: row.tenant_id,
        tenantName: row.tenant_name,
        ownerEmail: row.owner_email ?? null,
        ownerPhone: row.owner_phone ?? null,
        signedUpAt: row.signed_up_at,
      }),
    );
    const result = await sendTelegram(token, PLATFORM_OWNER_CHAT_ID, text);
    try {
      await serviceRpc(env, "telegram_mark_signup_notified", {
        _token: token,
        _tenant: row.tenant_id,
        _sent: result.ok,
        _message_id: result.messageId,
        _error: result.ok ? null : "telegram rejected the message",
      });
    } catch (error) {
      console.error("signup notification log failed", row.tenant_id, error);
    }
    if (result.ok) sent += 1;
  }
  return sent;
}

/** One queued "this cafe's period is about to end" notice. */
type PendingExpiry = {
  id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_phone?: string | null;
  kind: string;
  plan_name?: string | null;
  period_end: string;
  days_left: number;
};

/**
 * Warns the platform owner before a trial or a paid period runs out.
 *
 * The database decides what is due — one notice per subscription period, queued a
 * day ahead — and this only sends what is still unsent and marks it, so a repeated
 * run never sends the same warning twice and a failed send stays queued for the
 * next five-minute tick.
 */
async function sendExpiryNotices(env: ReportEnv): Promise<number> {
  const token = cleanSecret(env.TELEGRAM_BOT_TOKEN);
  if (!token) return 0;

  const rows = await serviceRpc<PendingExpiry[]>(env, "telegram_pending_expiry_notices", {
    _token: token,
  });

  let sent = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const notice: ExpiryNotice = {
      tenantId: row.tenant_id,
      tenantName: row.tenant_name,
      tenantPhone: row.tenant_phone ?? null,
      kind: row.kind,
      planName: row.plan_name ?? null,
      periodEnd: row.period_end,
      daysLeft: Number(row.days_left ?? 0),
    };
    const result = await sendTelegram(
      token,
      PLATFORM_OWNER_CHAT_ID,
      fitTelegramMessage(buildExpiryNoticeText(notice)),
    );
    try {
      await serviceRpc(env, "telegram_mark_expiry_notice_sent", {
        _token: token,
        _id: row.id,
        _sent: result.ok,
        _message_id: result.messageId,
        _error: result.ok ? null : "telegram rejected the message",
      });
    } catch (error) {
      console.error("expiry notice log failed", row.id, error);
    }
    if (result.ok) sent += 1;
  }
  return sent;
}

/** Every chat this report goes to. A cafe can have more than one; the first is the owner's. */
function chatsFor(row: DueReportRow): Array<number | string> {
  const list =
    Array.isArray(row.chat_ids) && row.chat_ids.length > 0 ? row.chat_ids : [row.chat_id];
  const chats: Array<number | string> = [];
  for (const chat of list) {
    if (chat == null) continue;
    if (chats.some((seen) => String(seen) === String(chat))) continue;
    chats.push(chat);
  }
  return chats;
}

/** What Telegram accepted, per chat, so a report can be traced to a message id later. */
async function recordDelivery(
  env: ReportEnv,
  token: string,
  row: DueReportRow,
  chatId: number | string,
  messageId: number | null,
): Promise<void> {
  try {
    await serviceRpc(env, "telegram_record_delivery", {
      _token: token,
      _tenant: row.tenant_id,
      _outbox: row.outbox_id ?? null,
      _kind: row.kind ?? "daily",
      _chat_id: Number(chatId),
      _message_id: messageId,
    });
  } catch (error) {
    console.error("delivery log failed", row.tenant_id, error);
  }
}

/**
 * Sends the report to every chat the cafe has linked. A report only counts as sent
 * when all of them took it: a cafe with two chats must not lose one of them because
 * the other one failed.
 */
async function sendToEveryChat(
  env: ReportEnv,
  token: string,
  row: DueReportRow,
  parts: string[],
): Promise<boolean> {
  for (const chat of chatsFor(row)) {
    for (const part of parts) {
      const sent = await sendTelegram(token, chat, part);
      if (!sent.ok) return false;
      await recordDelivery(env, token, row, chat, sent.messageId);
    }
  }
  return true;
}

/** Sends a report's parts to the one platform chat, recording each message id. */
async function sendPartsToPlatformChat(
  env: ReportEnv,
  token: string,
  row: DueReportRow,
  parts: string[],
): Promise<boolean> {
  for (const part of parts) {
    try {
      const sent = await sendTelegram(token, PLATFORM_OWNER_CHAT_ID, part);
      if (!sent.ok) {
        console.error("platform shift copy rejected", row.tenant_id, row.outbox_id ?? "");
        return false;
      }
      await recordDelivery(env, token, row, PLATFORM_OWNER_CHAT_ID, sent.messageId);
    } catch (error) {
      console.error("platform shift copy failed", row.tenant_id, error);
      return false;
    }
  }
  return true;
}

/**
 * The platform owner's own copy of a cafe's shift close.
 *
 * It goes out once: a cafe that has already linked the platform chat as one of its
 * own report chats (The King has) was sent this report through its own chats just
 * above, and a second copy would land twice in the same chat. A failure here is
 * logged and swallowed: the cafe's own report is what must not be lost.
 */
async function sendPlatformShiftCopy(
  env: ReportEnv,
  token: string,
  row: DueReportRow,
  parts: string[],
): Promise<void> {
  if (!needsPlatformCopy(chatsFor(row))) return;
  await sendPartsToPlatformChat(env, token, row, parts);
}

/**
 * Shift closes from cafes that have no Telegram channel of their own: nothing else
 * would ever send them, so the platform owner's copy is the only one, and it goes to
 * his chat alone. The database hands over only rows whose cafe has no working
 * Telegram chat, so a cafe that has one never appears here as well.
 */
async function sendPlatformOnlyShifts(env: ReportEnv): Promise<number> {
  const token = cleanSecret(env.TELEGRAM_BOT_TOKEN);
  if (!token) return 0;

  const rows = await serviceRpc<DueReportRow[]>(env, "telegram_platform_due_shifts", {
    _token: token,
  });
  let sent = 0;

  for (const row of Array.isArray(rows) ? rows : []) {
    const parts = shiftReportParts(row);
    if (!parts) continue;
    const ok = await sendPartsToPlatformChat(env, token, row, parts);
    if (!ok) continue;
    if (row.outbox_id) {
      try {
        await serviceRpc(env, "telegram_mark_outbox_sent", { _token: token, _id: row.outbox_id });
      } catch (error) {
        console.error("platform shift copy could not be marked sent", row.outbox_id, error);
      }
    }
    sent += 1;
  }

  return sent;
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

  const update = (await request.json().catch(() => null)) as {
    message?: { chat?: { id?: number }; text?: string };
  } | null;
  const chatId = update?.message?.chat?.id;
  const text = String(update?.message?.text ?? "");
  if (!chatId || !token) return new Response("ok");

  const match = text.match(/^\/start(?:@\w+)?\s+([A-Za-z0-9]+)/);
  if (!match) {
    await sendTelegram(
      token,
      chatId,
      "افتح CAFE OS، الإعدادات، تقرير المالك، واضغط ربط تليجرام، وبعدها ابعت الكود هنا.",
    );
    return new Response("ok");
  }

  try {
    await serviceRpc(env, "telegram_bind_chat", {
      _token: token,
      _code: match[1],
      _chat_id: chatId,
    });
    await sendTelegram(
      token,
      chatId,
      "تم ربط الشات بتقرير الكافيه اليومي. هيوصلك كل يوم في الميعاد اللي محدد في الإعدادات.",
    );
  } catch (error) {
    console.error(error);
    await sendTelegram(
      token,
      chatId,
      "الكود غير صحيح أو مستخدم قبل كده. خد كود جديد من الإعدادات.",
    );
  }
  return new Response("ok");
}

type ShiftPayload = {
  /** The session the report is about. Older rows carry the same fields at the top level. */
  session?: {
    opened_at: string;
    closed_at: string | null;
    opening_balance: number | null;
    expected_balance: number | null;
    closing_balance: number | null;
  } | null;
  opened_at?: string;
  closed_at?: string | null;
  opening_balance?: number | null;
  expected_balance?: number | null;
  closing_balance?: number | null;
  orders_count: number;
  sales: number;
  cash_sales?: number;
  card_sales?: number;
  wallet_sales?: number;
  methods?: Array<{ method: string; total: number; orders_count?: number }>;
  late_orders?: number | { count?: number; total?: number } | null;
  discount?: number | null;
  tax?: number | null;
  service?: number | null;
  drawer?: {
    cash_in?: number;
    outside?: number;
    withdrawals?: number;
    deposits?: number;
    cash_refunded?: number;
    expenses?: number;
    lines?: Array<{
      kind?: string | null;
      amount?: number | null;
      label?: string | null;
      at?: string | null;
      who?: string | null;
    }> | null;
  } | null;
  items?: Array<{
    name: string;
    quantity: number;
    unit_price: number;
    total: number;
    category?: string | null;
  }>;
  staff?: Array<{ name: string; orders_count: number; items_count: number; sales: number }>;
  split_bills?: { count?: number; total?: number } | null;
  unpaid?: { count?: number; total?: number } | null;
  refunds?: { count?: number; total?: number } | null;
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
  payload?: ShiftPayload | StocktakePayload | { text?: string };
  timezone?: string;
  tenant_id: string;
  chat_id: number | string;
  /** Every chat the report goes to; chat_id is the first one, for older rows. */
  chat_ids?: Array<number | string>;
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

/**
 * A shift close as the messages that carry it. A busy shift is longer than one
 * Telegram message allows, so the report goes out in parts, in order; null when
 * the queued payload is not a complete shift.
 */
function shiftReportParts(row: DueReportRow): string[] | null {
  const shift = row.payload as ShiftPayload | undefined;
  if (!shift) return null;
  const session = shift.session ?? null;
  const openedAt = session?.opened_at ?? shift.opened_at;
  const closedAt = session?.closed_at ?? shift.closed_at;
  if (!openedAt || !closedAt) return null;
  const lateOrders =
    typeof shift.late_orders === "object" && shift.late_orders !== null
      ? Number(shift.late_orders.count ?? 0)
      : Number(shift.late_orders ?? 0);
  const expected = session?.expected_balance ?? shift.expected_balance;
  const counted = session?.closing_balance ?? shift.closing_balance;
  // Counts arrive as {count,total}; the builder wants both numbers filled in.
  const pair = (value: { count?: number; total?: number } | null | undefined) =>
    value ? { count: Number(value.count ?? 0), total: Number(value.total ?? 0) } : null;

  return splitTelegramMessage(
    buildShiftReportText({
      cafeName: row.cafe_name ?? "CAFE OS",
      currency: row.currency ?? "EGP",
      timeZone: row.timezone ?? "Africa/Cairo",
      openedAt,
      closedAt,
      ordersCount: Number(shift.orders_count ?? 0),
      sales: Number(shift.sales ?? 0),
      ...(Array.isArray(shift.methods)
        ? {
            methods: shift.methods.map((method) => ({
              method: method.method,
              total: Number(method.total ?? 0),
              ordersCount: Number(method.orders_count ?? 0),
            })),
          }
        : {}),
      lateOrders,
      openingBalance: Number(session?.opening_balance ?? shift.opening_balance ?? 0),
      expectedBalance: expected == null ? null : Number(expected),
      closingBalance: counted == null ? null : Number(counted),
      discount: shift.discount ?? null,
      tax: shift.tax ?? null,
      service: shift.service ?? null,
      drawer: shift.drawer ?? null,
      items: Array.isArray(shift.items)
        ? shift.items.map((item) => ({
            name: String(item.name ?? ""),
            quantity: Number(item.quantity ?? 0),
            unit_price: Number(item.unit_price ?? 0),
            total: Number(item.total ?? 0),
            category: item.category ?? null,
          }))
        : [],
      staff: Array.isArray(shift.staff)
        ? shift.staff.map((member) => ({
            name: String(member.name ?? ""),
            orders_count: Number(member.orders_count ?? 0),
            items_count: Number(member.items_count ?? 0),
            sales: Number(member.sales ?? 0),
          }))
        : [],
      splitBills: pair(shift.split_bills),
      unpaid: pair(shift.unpaid),
      refunds: pair(shift.refunds),
    }),
  );
}

// Hourly tick. The database decides who is due, in each tenant's own timezone, and
// only hands over a tenant whose report has not gone out today. It marks the day
// sent only after Telegram accepts the message, so a failed send is retried.
async function sendDueOwnerReports(env: ReportEnv): Promise<number> {
  const token = cleanSecret(env.TELEGRAM_BOT_TOKEN);
  if (!token) return 0;
  let delivered = 0;

  const rows = await serviceRpc<DueReportRow[]>(env, "telegram_due_reports", { _token: token });

  for (const row of rows) {
    try {
      // A plain notice the platform queued for this cafe: a renewal reminder, or
      // anything the owner needs to hear in the cafe's own chat.
      if (row.kind === "notice") {
        const text = String((row.payload as { text?: string } | undefined)?.text ?? "").trim();
        if (!text) continue;
        const noticeSent = await sendToEveryChat(env, token, row, [fitTelegramMessage(text)]);
        if (noticeSent && row.outbox_id) {
          await serviceRpc(env, "telegram_mark_outbox_sent", { _token: token, _id: row.outbox_id });
          delivered += 1;
        }
        continue;
      }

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
        const takeSent = await sendToEveryChat(env, token, row, [text]);
        if (takeSent && row.outbox_id) {
          await serviceRpc(env, "telegram_mark_outbox_sent", { _token: token, _id: row.outbox_id });
          delivered += 1;
        }
        continue;
      }

      if (row.kind === "shift") {
        const parts = shiftReportParts(row);
        if (!parts) continue;
        // The cafe's own chats first: that copy is the one that must not be lost.
        const shiftSent = await sendToEveryChat(env, token, row, parts);
        // Then the platform owner's own chat, once, best effort.
        await sendPlatformShiftCopy(env, token, row, parts);
        if (shiftSent && row.outbox_id) {
          await serviceRpc(env, "telegram_mark_outbox_sent", { _token: token, _id: row.outbox_id });
          delivered += 1;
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
      const sent = await sendToEveryChat(env, token, row, [text]);
      if (sent) {
        await serviceRpc(env, "telegram_mark_sent", {
          _token: token,
          _tenant: row.tenant_id,
          _day: row.today,
        });
        delivered += 1;
      }
    } catch (error) {
      console.error("daily owner report failed", row.tenant_id, error);
    }
  }

  return delivered;
}

type PushEvent = {
  kind?: string;
  tenant?: string;
  roles?: string[];
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
};

type PushTargets = {
  ok?: boolean;
  subscriptions?: PushDevice[];
  vapid?: Vapid;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Runs the report sender now, for the case where the Worker's own five-minute
 * schedule is not firing: the same code the cron calls, so a queued close still
 * goes out through the real sender instead of being rebuilt somewhere else. The
 * caller proves itself with the push shared secret, and only rows the database
 * still has unsent are touched, so calling it twice never sends a report twice.
 */
async function handleReportDispatch(request: Request, env: ReportEnv): Promise<Response> {
  const secret = request.headers.get("x-push-secret") ?? "";
  try {
    const targets = await serviceRpc<{ ok?: boolean }>(env, "push_targets", {
      _secret: secret,
      _tenant: null,
      _roles: [],
    });
    if (!targets?.ok) return jsonResponse({ error: "forbidden" }, 403);
  } catch (error) {
    console.error("report dispatch refused", error);
    return jsonResponse({ error: "lookup failed" }, 502);
  }

  try {
    // The truth about what went out is in telegram_deliveries, one row per chat and
    // message id; this only says the sender ran.
    await sendDueOwnerReports(env);
    return jsonResponse({ dispatched: true });
  } catch (error) {
    return jsonResponse({ error: String((error as Error)?.message ?? error).slice(0, 200) }, 502);
  }
}

/**
 * The signup page calls this the moment a cafe is created, so the notice arrives
 * at once instead of waiting for the five-minute schedule. Any signed-in user may
 * ring it: the only thing it can do is send notices the database already queued
 * for the platform owner's own chat.
 */
async function handleSignupNotify(request: Request, env: ReportEnv): Promise<Response> {
  const accessToken = (request.headers.get("authorization") ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  if (!accessToken) return jsonResponse({ error: "unauthorized" }, 401);

  try {
    const { url, key } = supabaseBase(env);
    const response = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: key, authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return jsonResponse({ error: "unauthorized" }, 401);
    const user = (await response.json().catch(() => null)) as { id?: string } | null;
    if (!user?.id) return jsonResponse({ error: "unauthorized" }, 401);
  } catch (error) {
    console.error("signup notify auth check failed", error);
    return jsonResponse({ error: "auth unavailable" }, 502);
  }

  const body = (await request.json().catch(() => null)) as { tenant_id?: unknown } | null;
  const tenantId = typeof body?.tenant_id === "string" ? body.tenant_id : undefined;

  try {
    const sent = await sendPendingSignupNotifications(env, tenantId);
    return jsonResponse({ sent });
  } catch (error) {
    console.error("signup notification failed", error);
    return jsonResponse({ error: "notify failed" }, 502);
  }
}

/**
 * A read-only probe for the report sender, for when a close produces no message:
 * does this Worker hold the bot token, does the database accept it, is anything
 * queued, and does Telegram still know the bot? It never returns the token and
 * never sends a message. The caller proves itself with the push shared secret,
 * the same one the station uses, and the database checks it.
 */
async function handleReportStatus(request: Request, env: ReportEnv): Promise<Response> {
  const secret = request.headers.get("x-push-secret") ?? "";
  try {
    const targets = await serviceRpc<{ ok?: boolean }>(env, "push_targets", {
      _secret: secret,
      _tenant: null,
      _roles: [],
    });
    if (!targets?.ok) return jsonResponse({ error: "forbidden" }, 403);
  } catch (error) {
    console.error("report status probe failed", error);
    return jsonResponse({ error: "lookup failed" }, 502);
  }

  const token = cleanSecret(env.TELEGRAM_BOT_TOKEN);
  const status: Record<string, unknown> = {
    token_present: token.length > 0,
    token_length: token.length,
    database_accepts_token: false,
    queued_rows: 0,
    bot: null,
  };
  if (!token) return jsonResponse(status);

  try {
    const rows = await serviceRpc<unknown[]>(env, "telegram_due_reports", { _token: token });
    status.database_accepts_token = true;
    status.queued_rows = Array.isArray(rows) ? rows.length : 0;
  } catch (error) {
    status.database_accepts_token = false;
    status.database_error = String((error as Error)?.message ?? error).slice(0, 200);
  }

  try {
    const answer = (await fetch(`${TELEGRAM_API}/bot${token}/getMe`).then((response) =>
      response.json(),
    )) as {
      ok?: boolean;
      result?: { username?: string };
    };
    status.bot = answer?.ok ? (answer.result?.username ?? null) : "rejected";
  } catch {
    status.bot = "unreachable";
  }
  return jsonResponse(status);
}

/**
 * The station's phone, rung from here.
 *
 * The database trigger posts one event; this worker asks the database which
 * devices that event belongs to and signs the push with the key the database
 * hands back. The worker holds no key of its own: the shared secret in the
 * request is what proves the call, and the database checks it.
 */
/**
 * Cafe testimonials from /rate.
 *
 * The table grants nothing to anon or authenticated, so this pair of handlers and
 * the two SECURITY DEFINER functions they call are the whole surface. Validation
 * and the three-per-day limit live in the database function, so a caller that
 * skips this API and posts to the REST endpoint gets the same rules.
 *
 * The address is hashed with a fixed salt before it is stored: it exists only to
 * count submissions per day, and it is never returned to a browser.
 */
async function hashSubmitterAddress(address: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${address}|cafeos-reviews-v1`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function handleReviewSubmit(request: Request, env: ReportEnv): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return jsonResponse({ ok: false, reason: "invalid_body" }, 400);

  // Honeypot: a person never fills a field they cannot see, a script usually does.
  // A filled honeypot is stored as 'hidden' rather than thrown away: losing a real
  // testimonial because a browser autofilled an invisible field is worse than one
  // spam row nobody reads. The sender is told it worked either way.
  const honeypotFilled = typeof body.company_url_confirm === "string" && body.company_url_confirm.trim() !== "";

  const field = (value: unknown, max: number) =>
    typeof value === "string" ? value.trim().slice(0, max) : "";
  const address = (request.headers.get("cf-connecting-ip") ?? "").split(",")[0].trim();
  const ipHash = address ? await hashSubmitterAddress(address) : null;

  try {
    const result = await serviceRpc<{ ok?: boolean; reason?: string; id?: string }>(
      env,
      "submit_cafe_review",
      {
        p_cafe_name: field(body.cafeName, 80),
        p_area: field(body.area, 80),
        p_rating: Number(body.rating),
        p_q1: field(body.q1, 120),
        p_q2: field(body.q2, 120),
        p_q3: field(body.q3, 40),
        p_extra: field(body.extra, 400) || null,
        p_ip_hash: ipHash,
        p_hidden: honeypotFilled,
        // A testimonial recorded while signed in as platform staff is kept and
        // shown as an attributed quote, but it never enters the average or the
        // AggregateRating: Google requires those to come from the user.
        p_source: request.headers.get("authorization") ? "admin" : "public",
      },
    );
    if (!result?.ok) {
      const limited = result?.reason === "rate_limited";
      return jsonResponse({ ok: false, reason: result?.reason ?? "rejected" }, limited ? 429 : 400);
    }
    return jsonResponse({ ok: true, id: result.id });
  } catch (error) {
    console.error("review submit failed", error);
    return jsonResponse({ ok: false, reason: "server_error" }, 502);
  }
}

async function handleReviewsList(_request: Request, env: ReportEnv): Promise<Response> {
  try {
    const rows = await serviceRpc<unknown>(env, "list_cafe_reviews", { p_limit: 100 });
    return jsonResponse({ reviews: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error("reviews list failed", error);
    // An empty list keeps the page renderable; the failure is in the logs.
    return jsonResponse({ reviews: [] });
  }
}

/**
 * The sitemap is generated from the pages that actually exist and from the
 * state of the reviews page, not from a hand-kept file: /reviews is listed only
 * while there is at least one published testimonial, because an empty reviews
 * page is noindex and should not be advertised.
 */
const SITEMAP_PATHS: {
  path: string;
  priority: string;
  changefreq: string;
  /**
   * The date the page's own file last changed in git (UTC, YYYY-MM-DD).
   * A fixed value, not the request time: it moves only when the page is
   * actually edited, which is what makes it usable as a recrawl signal.
   *
   * Refresh one with: git log -1 --format=%cs -- src/routes/<route>.tsx
   */
  lastmod: string;
}[] = [
  // "/" redirects to /auth (the owner's decision: the sign-in page is the home
  // page), so it is not listed — a sitemap lists the URL that answers.
  {
    path: "/auth",
    priority: "1.0",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/pricing",
    priority: "0.9",
    changefreq: "weekly",
    lastmod: "2026-12-25",
  },
  {
    path: "/system",
    priority: "0.9",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/how-it-works",
    priority: "0.9",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/works-offline",
    priority: "0.9",
    changefreq: "weekly",
    lastmod: "2026-12-25",
  },
  {
    path: "/start",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-25",
  },
  {
    path: "/help",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-25",
  },
  {
    path: "/cashier",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/inventory",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/staff",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/reports",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/branches",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/case-studies",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/features",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/features/cashier",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/features/inventory",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/features/qr-menu",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/features/shifts-reports",
    priority: "0.8",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/cafe-management-cairo",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/cafe-management-giza",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/cafe-management-6-october",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/blog/best-cafe-management-software-egypt",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/compare-foodics",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/compare-loyverse",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/compare-dexef",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/compare-hyper-design",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/compare-noaat",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/compare-eco-nizam",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/compare-tawlety",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/foodics-alternative-shisha",
    priority: "0.9",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/works-with",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-25",
  },
  {
    path: "/calculator",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
  {
    path: "/partners",
    priority: "0.7",
    changefreq: "weekly",
    lastmod: "2026-12-24",
  },
];

async function handleSitemap(_request: Request, env: ReportEnv): Promise<Response> {
  const origin = "https://little-cafe-command.cafeos.workers.dev";
  let hasReviews = false;
  try {
    const rows = await serviceRpc<unknown>(env, "list_cafe_reviews", { p_limit: 1 });
    hasReviews = Array.isArray(rows) && rows.length > 0;
  } catch (error) {
    // If the read fails, keep the reviews page out rather than advertising a
    // page that may be rendering empty.
    console.error("sitemap: reviews read failed", error);
  }

  const entries = SITEMAP_PATHS.map((entry) => entry);
  if (hasReviews)
    entries.splice(6, 0, {
      path: "/reviews",
      priority: "0.9",
      changefreq: "weekly",
      lastmod: "2026-12-25",
    });

  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries
      .map(
        (entry) =>
          `  <url>\n    <loc>${origin}${entry.path}</loc>\n    <lastmod>${entry.lastmod}</lastmod>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>\n`,
      )
      .join("") +
    "</urlset>\n";

  return new Response(body, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}

async function handlePushSend(request: Request, env: ReportEnv): Promise<Response> {
  const secret = request.headers.get("x-push-secret") ?? "";
  const event = (await request.json().catch(() => null)) as PushEvent | null;
  if (!event?.tenant || !Array.isArray(event.roles) || event.roles.length === 0) {
    return jsonResponse({ error: "bad event" }, 400);
  }

  let targets: PushTargets;
  try {
    targets = await serviceRpc<PushTargets>(env, "push_targets", {
      _secret: secret,
      _tenant: event.tenant,
      _roles: event.roles,
    });
  } catch (error) {
    console.error("push targets failed", error);
    return jsonResponse({ error: "lookup failed" }, 502);
  }
  if (!targets?.ok) return jsonResponse({ error: "forbidden" }, 403);

  const devices = targets.subscriptions ?? [];
  const vapid = targets.vapid;
  if (devices.length === 0 || !vapid) return jsonResponse({ sent: 0 });

  const message: PushMessage = {
    title: event.title ?? "Cafe OS",
    body: event.body ?? "",
    url: event.url ?? "/app",
    tag: event.tag ?? event.kind ?? "cafe-os",
    kind: event.kind ?? "generic",
  };

  let key: CryptoKey;
  try {
    key = await signingKeyFor(vapid);
  } catch (error) {
    console.error("push signing key unusable", error);
    return jsonResponse({ error: "bad key" }, 500);
  }

  let sent = 0;
  const dead: string[] = [];
  const failed: number[] = [];
  await Promise.all(
    devices.map(async (device) => {
      try {
        const result = await sendToDevice(device, message, key, vapid);
        if (result.gone) dead.push(device.id);
        else if (result.status >= 200 && result.status < 300) sent += 1;
        else failed.push(result.status);
      } catch (error) {
        failed.push(0);
        console.error("push send failed", device.id, error);
      }
    }),
  );

  if (dead.length > 0) {
    try {
      await serviceRpc(env, "push_drop", { _secret: secret, _ids: dead });
    } catch (error) {
      console.error("push cleanup failed", error);
    }
  }
  if (failed.length > 0) console.error("push failures", JSON.stringify(failed));
  return jsonResponse({ sent, removed: dead.length, failed: failed.length });
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  async scheduled(_event: unknown, env: unknown, ctx: unknown) {
    // The schedule carries five: a read-only touch of the database, the cafes' own
    // reports, any new-cafe notice whose page never got the chance to ask for it,
    // the shift closes of cafes that have no Telegram chat of their own, and the
    // warning before a period runs out.
    //
    // The touch comes first and does not depend on the Telegram token: Supabase
    // pauses a Free-plan project after a week without user queries, and every
    // report task below returns early when no bot token is set. It reads one
    // published review through the same public function the site already uses and
    // writes nothing.
    const work = Promise.all([
      serviceRpc(env as ReportEnv, "list_cafe_reviews", { p_limit: 1 }).catch((error) =>
        console.error("keepalive failed", error),
      ),
      sendDueOwnerReports(env as ReportEnv).catch((error) => console.error(error)),
      sendPendingSignupNotifications(env as ReportEnv).catch((error) => console.error(error)),
      sendExpiryNotices(env as ReportEnv).catch((error) => console.error(error)),
      sendPlatformOnlyShifts(env as ReportEnv).catch((error) => console.error(error)),
    ]);
    const executionContext = ctx as { waitUntil?: (p: Promise<unknown>) => void } | undefined;
    if (executionContext?.waitUntil) executionContext.waitUntil(work);
    else await work;
  },

  async fetch(request: Request, env: unknown, ctx: unknown) {
    const path = new URL(request.url).pathname;
    if (path === "/api/telegram/webhook") {
      if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
      return handleTelegramWebhook(request, env as ReportEnv);
    }
    if (path === "/api/reports/dispatch") {
      if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
      return handleReportDispatch(request, env as ReportEnv);
    }
    if (path === "/api/reports/status") {
      if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
      return handleReportStatus(request, env as ReportEnv);
    }
    if (path === "/api/signup/notify") {
      if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
      return handleSignupNotify(request, env as ReportEnv);
    }
    if (path === "/sitemap.xml") {
      return handleSitemap(request, env as ReportEnv);
    }
    if (path === "/api/reviews") {
      if (request.method === "POST") return handleReviewSubmit(request, env as ReportEnv);
      if (request.method === "GET") return handleReviewsList(request, env as ReportEnv);
      return new Response("method not allowed", { status: 405 });
    }
    if (path === "/api/push/send") {
      // A GET is how a station asks whether this sender exists at all.
      if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
      return handlePushSend(request, env as ReportEnv);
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
