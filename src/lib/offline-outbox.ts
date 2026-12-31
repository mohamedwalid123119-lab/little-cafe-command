// The device's outbox: shifts and the sales taken under them, in the order they
// happened.
//
// A shift opened with no connection and the sales taken under it belong to the
// same drawer, so replaying them out of order would put a sale on the wrong
// shift and close a drawer that is missing it. Everything queued here is replayed
// oldest first, one shift at a time: open it, upload its sales, then close it if
// it was closed on the till. A shift whose sale the server refused for stock
// holds its own close, and nothing after it moves, until the cashier resolves it.

import {
  errorMessage,
  isAlreadyPaid,
  isAlreadySent,
  isNetworkFailure,
  isShiftClosed,
  isStockShort,
  type OfflineSale,
} from "./offline-sales";
import type { OfflineShift } from "./offline-shifts";

export interface OpenSessionRow {
  id: string;
  openedAt: string;
}

export interface OutboxClient {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { message: string } | null }>;
  /** The branch's open shift, whoever opened it: one drawer per branch. */
  openSession(branchId: string): Promise<OpenSessionRow | null>;
  /** Fallback for a database that does not have the open-shift call yet. */
  insertSession(input: {
    tenantId: string;
    branchId: string;
    openingBalance: number;
    openedAt: string;
  }): Promise<string>;
}

export interface OutboxStore {
  shifts(): Promise<OfflineShift[]>;
  sales(): Promise<OfflineSale[]>;
  saveShift(id: string, patch: Partial<OfflineShift>): Promise<void>;
  saveSale(id: string, patch: Partial<OfflineSale>): Promise<void>;
}

export interface OutboxResult {
  sent: number;
  refused: number;
  waiting: number;
  shiftsOpened: number;
  shiftsClosed: number;
  /** Why the replay stopped short, in words the cashier can act on. */
  held: string | null;
}

type SaleOutcome = "done" | "blocked" | "refused" | "network" | "needs_shift";
type ShiftOutcome = "done" | "network" | "refused";

// The database has no open-shift call yet, or no close time argument yet: the
// queue still runs, it only loses the exact time. Same rule the sale replay uses
// for mark_order_offline_origin.
const MISSING_FUNCTION =
  /could not find the function|does not exist in the schema cache|schema cache/i;
const ALREADY_CLOSED = /مغلقة بالفعل|already closed/i;

function byCreatedAt(a: OfflineSale, b: OfflineSale): number {
  return a.createdAt.localeCompare(b.createdAt);
}

function emptyResult(): OutboxResult {
  return { sent: 0, refused: 0, waiting: 0, shiftsOpened: 0, shiftsClosed: 0, held: null };
}

async function replaySale(
  client: OutboxClient,
  store: OutboxStore,
  sale: OfflineSale,
): Promise<SaleOutcome> {
  try {
    let serverOrderId = sale.serverOrderId;
    let status = sale.status;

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
        _discount: sale.discountPercent ? null : sale.discount,
        _discount_percent: sale.discountPercent ?? null,
        _notes: sale.notes,
        // A queued sale is its own ticket. The database also has an overload
        // that appends to a table's open ticket, and leaving the flag out makes
        // the call ambiguous - the server refuses it outright.
        _append: false,
      });
      if (error) throw error;
      serverOrderId = data as string;
      // The bill was taken before this shift opened: say so, so the shift report
      // can show it as late instead of pretending it happened just now.
      // The rounds this till already printed for the barista travel with the sale,
      // so the station knows the paper is out and does not print it again.
      const rounds = sale.baristaTicketRounds ?? [];
      let stamped = await client.rpc("mark_order_offline_origin", {
        _order: serverOrderId,
        _captured_at: sale.createdAt,
        _device: sale.deviceId,
        _barista_rounds: rounds,
      });
      if (stamped.error && MISSING_FUNCTION.test(stamped.error.message)) {
        // A database without the fourth argument yet still takes the sale; only
        // the printed-round mark is missing.
        stamped = await client.rpc("mark_order_offline_origin", {
          _order: serverOrderId,
          _captured_at: sale.createdAt,
          _device: sale.deviceId,
        });
      }
      if (stamped.error) {
        // A database without the column yet keeps the sale; only the "late" mark
        // is missing, and that is not worth blocking a real sale over.
        console.warn("offline origin not recorded", stamped.error.message);
      }
      status = "drafted";
      await store.saveSale(sale.id, { serverOrderId, status, attempts: sale.attempts + 1 });
    }

    if (status !== "sent" && status !== "done") {
      const { error } = await client.rpc("send_order_to_barista", { _order: serverOrderId });
      if (error && !isAlreadySent(error.message)) throw error;
      status = "sent";
      await store.saveSale(sale.id, { status });
      // The paper already went out at the till. Recording the print keeps the
      // order's own trail honest and makes the station's print count agree.
      for (const round of sale.baristaTicketRounds ?? []) {
        const printed = await client.rpc("record_order_print", {
          _order: serverOrderId,
          _print_kind: "barista_ticket",
          _round: round,
        });
        if (printed.error) console.warn("till print not recorded", printed.error.message);
      }
    }

    const { error: payError } = await client.rpc("pay_order", {
      _order: serverOrderId,
      _payment_method: sale.method,
    });
    if (payError && !isAlreadyPaid(payError.message)) throw payError;

    await store.saveSale(sale.id, { status: "done", error: null });
    return "done";
  } catch (error) {
    if (isNetworkFailure(error)) {
      await store.saveSale(sale.id, { error: "لا يوجد اتصال — ستُعاد المحاولة تلقائيًا" });
      return "network";
    }
    const message = errorMessage(error);
    if (isShiftClosed(message)) {
      // Every later sale would hit the same wall, so the replay stops here.
      await store.saveSale(sale.id, { status: "needs_shift", error: message });
      return "needs_shift";
    }
    if (isStockShort(message)) {
      // Other sales may be fine: keep going and leave this one for the cashier.
      await store.saveSale(sale.id, { status: "needs_stock", error: message });
      return "blocked";
    }
    await store.saveSale(sale.id, { status: "refused", error: message });
    return "refused";
  }
}

async function replayShiftOpen(
  client: OutboxClient,
  store: OutboxStore,
  shift: OfflineShift,
): Promise<{ outcome: ShiftOutcome; sessionId: string | null; opened: boolean }> {
  try {
    // A shift is per branch, not per till: if one is already open, the sales taken
    // offline belong to it and the drawer is the same one. Adopting it keeps the
    // cafe on one shift instead of two that each claim the same cash.
    const existing = await client.openSession(shift.branchId);
    if (existing) {
      // Nothing about the shift's own state changes here: it may already be
      // waiting to close, and adopting its server row must not reopen it.
      await store.saveShift(shift.id, {
        serverSessionId: existing.id,
        openedOnDevice: false,
        error: null,
      });
      return { outcome: "done", sessionId: existing.id, opened: false };
    }

    const { data, error } = await client.rpc("open_cash_session", {
      _branch: shift.branchId,
      _opening_balance: shift.openingBalance,
      _opened_at: shift.openedAt,
      _client_ref: shift.id,
    });

    if (!error && data) {
      const sessionId = String(data);
      await store.saveShift(shift.id, {
        serverSessionId: sessionId,
        openedOnDevice: false,
        error: null,
        attempts: shift.attempts + 1,
      });
      return { outcome: "done", sessionId, opened: true };
    }

    if (error && MISSING_FUNCTION.test(error.message)) {
      const sessionId = await client.insertSession({
        tenantId: shift.tenantId,
        branchId: shift.branchId,
        openingBalance: shift.openingBalance,
        openedAt: shift.openedAt,
      });
      await store.saveShift(shift.id, {
        serverSessionId: sessionId,
        openedOnDevice: false,
        error: null,
        attempts: shift.attempts + 1,
      });
      return { outcome: "done", sessionId, opened: true };
    }

    if (error && isNetworkFailure(error)) {
      await store.saveShift(shift.id, { error: "لا يوجد اتصال — الوردية لسه على الجهاز" });
      return { outcome: "network", sessionId: null, opened: false };
    }

    const message = error ? error.message : "تعذر فتح الوردية على السيرفر";
    await store.saveShift(shift.id, {
      state: "refused",
      error: message,
      attempts: shift.attempts + 1,
    });
    return { outcome: "refused", sessionId: null, opened: false };
  } catch (error) {
    if (isNetworkFailure(error)) {
      await store.saveShift(shift.id, { error: "لا يوجد اتصال — الوردية لسه على الجهاز" });
      return { outcome: "network", sessionId: null, opened: false };
    }
    await store.saveShift(shift.id, { state: "refused", error: errorMessage(error) });
    return { outcome: "refused", sessionId: null, opened: false };
  }
}

async function replayShiftClose(
  client: OutboxClient,
  store: OutboxStore,
  shift: OfflineShift,
  sessionId: string,
): Promise<ShiftOutcome> {
  const closingBalance = shift.closingBalance ?? 0;
  try {
    const withTime = await client.rpc("close_cash_session", {
      _session: sessionId,
      _closing_balance: closingBalance,
      _notes: shift.closeNotes,
      _closed_at: shift.closedAt,
    });
    let error = withTime.error;
    if (error && MISSING_FUNCTION.test(error.message)) {
      // A database that cannot take the offline close time yet still closes the
      // shift; only the recorded end time is the upload time instead of the real one.
      const withoutTime = await client.rpc("close_cash_session", {
        _session: sessionId,
        _closing_balance: closingBalance,
        _notes: shift.closeNotes,
      });
      error = withoutTime.error;
    }
    if (error && !ALREADY_CLOSED.test(error.message)) {
      if (isNetworkFailure(error)) {
        await store.saveShift(shift.id, { error: "لا يوجد اتصال — قفل الوردية لسه على الجهاز" });
        return "network";
      }
      await store.saveShift(shift.id, { state: "refused", error: error.message });
      return "refused";
    }
    await store.saveShift(shift.id, {
      state: "closed",
      error: error ? error.message : null,
      attempts: shift.attempts + 1,
    });
    return "done";
  } catch (error) {
    if (isNetworkFailure(error)) {
      await store.saveShift(shift.id, { error: "لا يوجد اتصال — قفل الوردية لسه على الجهاز" });
      return "network";
    }
    await store.saveShift(shift.id, { state: "refused", error: errorMessage(error) });
    return "refused";
  }
}

/**
 * Replays everything the till queued while it had no connection. Safe to call on
 * every reconnect and on a timer: a step already accepted is marked done and is
 * not sent twice.
 */
export async function drainOutbox(
  client: OutboxClient,
  store: OutboxStore,
  options: { isOnline?: () => boolean } = {},
): Promise<OutboxResult> {
  const isOnline = options.isOnline ?? (() => true);
  const result = emptyResult();
  const shifts = (await store.shifts())
    .slice()
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  const sales = await store.sales();

  const finish = async (): Promise<OutboxResult> => {
    const remaining = await store.sales();
    result.waiting = remaining.filter((sale) => sale.status !== "done").length;
    return result;
  };

  // Sales this device never tied to a local shift (taken before the outbox existed,
  // or on a shift another till opened) belong to whatever shift is open now.
  for (const sale of sales
    .filter((row) => !row.localShiftId && row.status !== "done")
    .sort(byCreatedAt)) {
    if (!isOnline()) return finish();
    const outcome = await replaySale(client, store, sale);
    if (outcome === "done") result.sent += 1;
    else if (outcome === "refused") result.refused += 1;
    else if (outcome === "network" || outcome === "needs_shift") return finish();
  }

  for (const shift of shifts) {
    if (shift.state === "closed") continue;

    let sessionId = shift.serverSessionId;
    if (!sessionId) {
      if (!isOnline()) return finish();
      const opened = await replayShiftOpen(client, store, shift);
      if (opened.outcome === "network") return finish();
      if (opened.outcome === "refused") {
        result.held = `وردية ${new Date(shift.openedAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })} مش عارفة تتفتح على السيرفر: ${shift.error ?? ""}`;
        return finish();
      }
      sessionId = opened.sessionId;
      if (opened.opened) result.shiftsOpened += 1;
    }

    let blockedSales = 0;
    for (const sale of sales
      .filter((row) => row.localShiftId === shift.id && row.status !== "done")
      .sort(byCreatedAt)) {
      if (!isOnline()) return finish();
      const outcome = await replaySale(client, store, sale);
      if (outcome === "done") result.sent += 1;
      else if (outcome === "refused") {
        result.refused += 1;
        blockedSales += 1;
      } else if (outcome === "blocked") blockedSales += 1;
      else if (outcome === "network" || outcome === "needs_shift") return finish();
    }

    if (shift.closedAt && shift.closingBalance != null && sessionId) {
      if (blockedSales > 0) {
        // Closing now would settle a drawer whose sale never reached the server.
        result.held = `قفل الوردية مستني ${blockedSales} بيعة لسه متعارضة على الجهاز`;
        return finish();
      }
      const closed = await replayShiftClose(client, store, shift, sessionId);
      if (closed === "network") return finish();
      if (closed === "refused") {
        result.held = `قفل الوردية مش عارف يتم على السيرفر: ${shift.error ?? ""}`;
        return finish();
      }
      result.shiftsClosed += 1;
    }
  }

  return finish();
}
