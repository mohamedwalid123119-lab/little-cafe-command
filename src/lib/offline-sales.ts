// Selling with no connection.
//
// A sale taken offline is written to the device first and replayed later by the
// outbox, in the same order the three server calls happen online: create the
// draft, send it to the barista, then take the money. Each step is remembered
// separately so a retry resumes instead of creating a second order.

import { SALES_STORE, deleteRecord, getAllRecords, putRecord } from "./offline-store";
import type { OrderType, PaymentMethod } from "./pos";

export type OfflineSaleStatus =
  "waiting" | "drafted" | "sent" | "done" | "refused" | "needs_shift" | "needs_stock";

export interface OfflineSaleItem {
  variantId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  notes?: string | null;
  /** Which station makes it: the till prints the barista lines on its own paper. */
  station?: string | null;
}

export interface OfflineSale {
  id: string;
  createdAt: string;
  deviceId: string;
  tenantId: string;
  branchId: string;
  sessionId: string | null;
  /** The device's own shift record, which the outbox opens and closes in order. */
  localShiftId: string | null;
  orderType: OrderType;
  tableLabel: string | null;
  notes: string | null;
  discount: number;
  /** The percentage the discount was taken as, when the till took it as one. */
  discountPercent?: number | null;
  subtotal: number;
  tax: number;
  total: number;
  method: PaymentMethod;
  items: OfflineSaleItem[];
  /** The number printed on the paper ticket while the server has not named it yet. */
  localNumber: string;
  /**
   * Rounds whose barista ticket this till printed while it was offline. The
   * station is told, so the same round is not printed twice.
   */
  baristaTicketRounds?: number[];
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
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  return `sale-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A fetch that never reached the server, as opposed to a rule that refused it. */
export function isNetworkFailure(error: unknown): boolean {
  if (!error) return false;
  const message =
    error instanceof Error
      ? error.message
      : String((error as { message?: string } | null)?.message ?? error);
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

export async function patchSale(id: string, patch: Partial<OfflineSale>): Promise<void> {
  const rows = await getAllRecords<OfflineSale>(SALES_STORE);
  const current = rows.find((row) => row.id === id);
  if (!current) return;
  await putRecord(SALES_STORE, { ...current, ...patch, updatedAt: new Date().toISOString() });
}

export type RpcResult = { data: unknown; error: { message: string } | null };
export type RpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => Promise<RpcResult>;
};

// The send step is idempotent on the server: a second send of a ticket whose
// items already went to the barista answers "nothing new to send" rather than
// failing, and the replay must treat that as sent or it loses the real reason
// the sale stopped (a stock conflict, most often).
const ALREADY_SENT = /مرسل|بالفعل|already|أصناف جديدة تتبعت/i;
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

export function isAlreadySent(message: string): boolean {
  return ALREADY_SENT.test(message);
}

export function isAlreadyPaid(message: string): boolean {
  return ALREADY_PAID.test(message);
}

export function isShiftClosed(message: string): boolean {
  return SHIFT_CLOSED.test(message);
}

export function isStockShort(message: string): boolean {
  return STOCK_SHORT.test(message);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String((error as { message?: string } | null)?.message ?? error);
}
