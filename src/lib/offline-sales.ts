// Selling with no connection.
//
// A sale taken offline is written to the device first and replayed later, in
// the same order the three server calls happen online: create the draft, send
// it to the barista, then take the money. Each step is remembered separately so
// a retry resumes instead of creating a second order.

import { SALES_STORE, deleteRecord, getAllRecords, putRecord } from "./offline-store";
import type { OrderType, PaymentMethod } from "./pos";

export type OfflineSaleStatus = "waiting" | "drafted" | "sent" | "done" | "refused" | "needs_shift" | "needs_stock";

export interface OfflineSaleItem {
  variantId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  notes?: string | null;
}

export interface OfflineSale {
  id: string;
  createdAt: string;
  deviceId: string;
  tenantId: string;
  branchId: string;
  sessionId: string | null;
  orderType: OrderType;
  tableLabel: string | null;
  notes: string | null;
  discount: number;
  subtotal: number;
  tax: number;
  total: number;
  method: PaymentMethod;
  items: OfflineSaleItem[];
  /** The number printed on the paper ticket while the server has not named it yet. */
  localNumber: string;
  status: OfflineSaleStatus;
  serverOrderId: string | null;
  attempts: number;
  error: string | null;
  updatedAt: string;
}

export type OfflineSaleInput = Omit<
  OfflineSale,
  "id" | "createdAt" | "status" | "attempts" | "updatedAt" | "deviceId" | "serverOrderId" | "error"
>;

const DEVICE_KEY = "cafeos-device-id";

/** A stable name for this till, so a stuck sale can be traced to a device. */
export function deviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY);
    if (existing) return existing;
    const created = newDeviceId();
    window.localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    return "unknown-device";
  }
}

function newDeviceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `sale-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A fetch that never reached the server, as opposed to a rule that refused it. */
export function isNetworkFailure(error: unknown): boolean {
  if (!error) return false;
  const message =
    error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error);
  return /failed to fetch|networkerror|load failed|fetch failed|network request failed|err_internet_disconnected|offline/i.test(
    message,
  );
}

export async function queueSale(input: OfflineSaleInput): Promise<OfflineSale> {
  const now = new Date().toISOString();
  const sale: OfflineSale = {
    ...input,
    id: newId(),
    createdAt: now,
    updatedAt: now,
    deviceId: deviceId(),
    status: "waiting",
    serverOrderId: null,
    attempts: 0,
    error: null,
  };
  await putRecord(SALES_STORE, sale);
  return sale;
}

export async function listSales(): Promise<OfflineSale[]> {
  const rows = await getAllRecords<OfflineSale>(SALES_STORE);
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function pendingSales(): Promise<OfflineSale[]> {
  return (await listSales()).filter((sale) => sale.status !== "done");
}

export async function removeSale(id: string): Promise<void> {
  await deleteRecord(SALES_STORE, id);
}

async function patchSale(id: string, patch: Partial<OfflineSale>): Promise<void> {
  const rows = await getAllRecords<OfflineSale>(SALES_STORE);
  const current = rows.find((row) => row.id === id);
  if (!current) return;
  await putRecord(SALES_STORE, { ...current, ...patch, updatedAt: new Date().toISOString() });
}

type RpcResult = { data: unknown; error: { message: string } | null };
type RpcClient = { rpc: (name: string, args: Record<string, unknown>) => Promise<RpcResult> };

const ALREADY_SENT = /مرسل|بالفعل|already/i;
const ALREADY_PAID = /مدفوع أو مغلق|بالفعل|already/i;
// The server refuses a new sale when no shift is open on the till. A queued sale
// replayed after the shift closed is not a rejection: it waits for the next
// shift, because marking it refused would hide a real sale from the cashier.
const SHIFT_CLOSED = /افتح الوردية|وردية الطلب مغلقة/;
// Two tills can sell the same last ingredient while both are offline. The server
// refuses to take stock below zero, so the second replay cannot be paid. That is
// not a sale to throw away: it is a real sale with a stock problem, and it stays
// on the device with the ingredient and balance the server named.
const STOCK_SHORT = /مخزون غير كافٍ/;

export interface DrainResult {
  sent: number;
  refused: number;
  waiting: number;
}

/**
 * Replays queued sales oldest first. It stops at the first sale the server
 * refuses and keeps it, with the reason, instead of pushing past it: a sale the
 * server will not accept is a fact the cashier has to see, not something to
 * skip over silently.
 */
export async function drainSales(client: RpcClient, onProgress?: () => void): Promise<DrainResult> {
  const rows = (await listSales()).filter((sale) => sale.status !== "done");
  let sent = 0;
  let refused = 0;

  for (const sale of rows) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) break;
    try {
      let serverOrderId = sale.serverOrderId;

      if (!serverOrderId) {
        const { data, error } = await client.rpc("create_draft_order", {
          _tenant: sale.tenantId,
          _branch: sale.branchId,
          _items: sale.items.map((item) => ({
            variant_id: item.variantId,
            quantity: item.quantity,
            ...(item.notes ? { notes: item.notes } : {}),
          })),
          _order_type: sale.orderType,
          _table_label: sale.tableLabel,
          _discount: sale.discount,
          _notes: sale.notes,
        });
        if (error) throw error;
        serverOrderId = data as string;
        // The bill was taken before this shift opened: say so, so the shift report
        // can show it as late instead of pretending it happened just now.
        const stamped = await client.rpc("mark_order_offline_origin", {
          _order: serverOrderId,
          _captured_at: sale.createdAt,
          _device: sale.deviceId,
        });
        if (stamped.error) {
          // A database without the column yet keeps the sale; only the "late" mark
          // is missing, and that is not worth blocking a real sale over.
          console.warn("offline origin not recorded", stamped.error.message);
        }
        await patchSale(sale.id, { serverOrderId, status: "drafted", attempts: sale.attempts + 1 });
      }

      if (sale.status === "waiting" || sale.status === "drafted") {
        const { error } = await client.rpc("send_order_to_barista", { _order: serverOrderId });
        if (error && !ALREADY_SENT.test(error.message)) throw error;
        await patchSale(sale.id, { status: "sent" });
      }

      const { error: payError } = await client.rpc("pay_order", {
        _order: serverOrderId,
        _payment_method: sale.method,
      });
      if (payError && !ALREADY_PAID.test(payError.message)) throw payError;

      await patchSale(sale.id, { status: "done", error: null });
      sent += 1;
    } catch (error) {
      if (isNetworkFailure(error)) {
        await patchSale(sale.id, { error: "لا يوجد اتصال — ستُعاد المحاولة تلقائيًا" });
        break;
      }
      const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error);
      if (SHIFT_CLOSED.test(message)) {
        // Every later sale would hit the same wall, so the drain stops here.
        await patchSale(sale.id, { status: "needs_shift", error: message });
        break;
      }
      if (STOCK_SHORT.test(message)) {
        // Other sales may be fine: keep going and leave this one for the cashier.
        await patchSale(sale.id, { status: "needs_stock", error: message });
        continue;
      }
      await patchSale(sale.id, { status: "refused", error: message });
      refused += 1;
    }
    onProgress?.();
  }

  const waiting = (await listSales()).filter((sale) => sale.status !== "done").length;
  return { sent, refused, waiting };
}
