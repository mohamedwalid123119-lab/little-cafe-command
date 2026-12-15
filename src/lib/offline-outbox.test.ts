import { describe, expect, it } from "vitest";
import { drainOutbox, type OutboxClient, type OutboxStore } from "./offline-outbox";
import { isAlreadySent, type OfflineSale } from "./offline-sales";
import type { OfflineShift } from "./offline-shifts";

type Call = { name: string; args: Record<string, unknown> };

function shift(overrides: Partial<OfflineShift> = {}): OfflineShift {
  return {
    id: "shift-1",
    tenantId: "tenant-1",
    branchId: "branch-1",
    deviceId: "device-1",
    openedAt: "2026-12-13T18:00:00.000Z",
    openingBalance: 500,
    serverSessionId: null,
    openedOnDevice: true,
    closedAt: null,
    closingBalance: null,
    closeNotes: null,
    state: "open",
    error: null,
    attempts: 0,
    updatedAt: "2026-12-13T18:00:00.000Z",
    ...overrides,
  };
}

function sale(overrides: Partial<OfflineSale> = {}): OfflineSale {
  return {
    id: "sale-1",
    createdAt: "2026-12-13T18:10:00.000Z",
    deviceId: "device-1",
    tenantId: "tenant-1",
    branchId: "branch-1",
    sessionId: null,
    localShiftId: "shift-1",
    orderType: "dine_in",
    tableLabel: "4",
    notes: null,
    discount: 0,
    subtotal: 50,
    tax: 0,
    total: 50,
    method: "cash",
    items: [{ variantId: "variant-1", name: "قهوة", quantity: 1, unitPrice: 50 }],
    localNumber: "O-01",
    status: "waiting",
    serverOrderId: null,
    attempts: 0,
    error: null,
    updatedAt: "2026-12-13T18:10:00.000Z",
    ...overrides,
  };
}

function fakeStore(shifts: OfflineShift[], sales: OfflineSale[]) {
  const shiftRows = shifts.map((row) => ({ ...row }));
  const saleRows = sales.map((row) => ({ ...row }));
  const store: OutboxStore = {
    shifts: async () => shiftRows.map((row) => ({ ...row })),
    sales: async () => saleRows.map((row) => ({ ...row })),
    saveShift: async (id, patch) => {
      const index = shiftRows.findIndex((row) => row.id === id);
      if (index >= 0) shiftRows[index] = { ...shiftRows[index]!, ...patch };
    },
    saveSale: async (id, patch) => {
      const index = saleRows.findIndex((row) => row.id === id);
      if (index >= 0) saleRows[index] = { ...saleRows[index]!, ...patch };
    },
  };
  return { store, shiftRows, saleRows };
}

function fakeClient(
  handlers: Record<
    string,
    (args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
  >,
) {
  const calls: Call[] = [];
  const client: OutboxClient = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      const handler = handlers[name];
      if (!handler) return { data: null, error: { message: `no handler for ${name}` } };
      return handler(args);
    },
    openSession: async () => null,
    insertSession: async () => "session-from-insert",
  };
  return { client, calls };
}

const ok =
  (data: unknown = null) =>
  async () => ({ data, error: null });

describe("drainOutbox", () => {
  it("opens the shift, uploads its sales in order, then closes it with the offline time", async () => {
    const { store } = fakeStore(
      [
        shift({
          closedAt: "2026-12-13T22:00:00.000Z",
          closingBalance: 550,
          closeNotes: null,
          state: "closing",
        }),
      ],
      [
        sale({ id: "sale-1", createdAt: "2026-12-13T18:10:00.000Z" }),
        sale({ id: "sale-2", createdAt: "2026-12-13T18:20:00.000Z", localNumber: "O-02" }),
      ],
    );
    let order = 0;
    const { client, calls } = fakeClient({
      open_cash_session: async () => ({ data: "session-1", error: null }),
      create_draft_order: async () => ({ data: `order-${++order}`, error: null }),
      mark_order_offline_origin: ok(),
      send_order_to_barista: ok(),
      pay_order: ok(),
      close_cash_session: ok(),
    });

    const result = await drainOutbox(client, store);

    expect(result.sent).toBe(2);
    expect(result.shiftsOpened).toBe(1);
    expect(result.shiftsClosed).toBe(1);
    expect(result.waiting).toBe(0);

    expect(calls.map((call) => call.name)).toEqual([
      "open_cash_session",
      "create_draft_order",
      "mark_order_offline_origin",
      "send_order_to_barista",
      "pay_order",
      "create_draft_order",
      "mark_order_offline_origin",
      "send_order_to_barista",
      "pay_order",
      "close_cash_session",
    ]);
    const draft = calls[1]!;
    // Without this the call matches both database overloads and is refused.
    expect(draft.args["_append"]).toBe(false);
    const open = calls[0]!;
    expect(open.args["_opened_at"]).toBe("2026-12-13T18:00:00.000Z");
    expect(open.args["_client_ref"]).toBe("shift-1");
    const close = calls[calls.length - 1]!;
    expect(close.args["_closed_at"]).toBe("2026-12-13T22:00:00.000Z");
    expect(close.args["_closing_balance"]).toBe(550);
  });

  it("adopts the shift another till already opened instead of opening a second one", async () => {
    const { store, shiftRows } = fakeStore([shift()], [sale()]);
    const { client, calls } = fakeClient({
      create_draft_order: async () => ({ data: "order-1", error: null }),
      mark_order_offline_origin: ok(),
      send_order_to_barista: ok(),
      pay_order: ok(),
    });
    client.openSession = async () => ({
      id: "session-from-other-till",
      openedAt: "2026-12-13T17:55:00.000Z",
    });

    const result = await drainOutbox(client, store);

    expect(result.sent).toBe(1);
    expect(result.shiftsOpened).toBe(0);
    expect(calls.some((call) => call.name === "open_cash_session")).toBe(false);
    expect(shiftRows[0]!.serverSessionId).toBe("session-from-other-till");
  });

  it("opens the shift by inserting the row when the database has no open call yet", async () => {
    const { store, shiftRows } = fakeStore([shift()], [sale()]);
    const { client, calls } = fakeClient({
      open_cash_session: async () => ({
        data: null,
        error: {
          message: "Could not find the function public.open_cash_session in the schema cache",
        },
      }),
      create_draft_order: async () => ({ data: "order-1", error: null }),
      mark_order_offline_origin: ok(),
      send_order_to_barista: ok(),
      pay_order: ok(),
    });

    const result = await drainOutbox(client, store);

    expect(result.sent).toBe(1);
    expect(shiftRows[0]!.serverSessionId).toBe("session-from-insert");
    expect(calls.some((call) => call.name === "create_draft_order")).toBe(true);
  });

  it("closes the shift without the offline time when the database does not take one", async () => {
    const { store } = fakeStore(
      [
        shift({
          serverSessionId: "session-1",
          openedOnDevice: false,
          closedAt: "2026-12-13T22:00:00.000Z",
          closingBalance: 550,
          state: "closing",
        }),
      ],
      [],
    );
    const { client, calls } = fakeClient({
      close_cash_session: async (args) => {
        if ("_closed_at" in args) {
          return {
            data: null,
            error: {
              message: "Could not find the function public.close_cash_session in the schema cache",
            },
          };
        }
        return { data: null, error: null };
      },
    });

    const result = await drainOutbox(client, store);

    expect(result.shiftsClosed).toBe(1);
    expect(calls.filter((call) => call.name === "close_cash_session")).toHaveLength(2);
    expect(calls[calls.length - 1]!.args["_closed_at"]).toBeUndefined();
  });

  it("holds the close while one of its sales is blocked by stock, and starts nothing after it", async () => {
    const { store, shiftRows, saleRows } = fakeStore(
      [
        shift({ closedAt: "2026-12-13T22:00:00.000Z", closingBalance: 550, state: "closing" }),
        shift({ id: "shift-2", openedAt: "2026-12-14T08:00:00.000Z" }),
      ],
      [sale()],
    );
    const { client, calls } = fakeClient({
      open_cash_session: async (args) => ({
        data: `session-${String(args["_client_ref"])}`,
        error: null,
      }),
      create_draft_order: async () => ({ data: "order-1", error: null }),
      mark_order_offline_origin: ok(),
      send_order_to_barista: ok(),
      pay_order: async () => ({
        data: null,
        error: { message: "مخزون غير كافٍ: بن — الرصيد المتاح 0" },
      }),
    });

    const result = await drainOutbox(client, store);

    expect(result.sent).toBe(0);
    expect(result.shiftsClosed).toBe(0);
    expect(result.shiftsOpened).toBe(1);
    expect(result.held).toContain("بيعة");
    expect(saleRows[0]!.status).toBe("needs_stock");
    expect(shiftRows[0]!.state).toBe("closing");
    expect(calls.some((call) => call.name === "close_cash_session")).toBe(false);
    // The next shift is not opened while the previous one still holds a sale.
    expect(calls.filter((call) => call.name === "open_cash_session")).toHaveLength(1);
  });

  it("stops on a lost connection and keeps the sale queued", async () => {
    const { store, saleRows } = fakeStore([shift()], [sale()]);
    const { client } = fakeClient({
      open_cash_session: async () => ({ data: "session-1", error: null }),
      create_draft_order: async () => {
        throw new Error("Failed to fetch");
      },
    });

    const result = await drainOutbox(client, store);

    expect(result.sent).toBe(0);
    expect(result.waiting).toBe(1);
    expect(saleRows[0]!.status).toBe("waiting");
    expect(saleRows[0]!.error).toContain("اتصال");
  });

  it("does not send a sale twice once the server accepted it", async () => {
    const { store } = fakeStore(
      [shift({ serverSessionId: "session-1", openedOnDevice: false })],
      [sale({ status: "done" })],
    );
    const { client, calls } = fakeClient({});

    const result = await drainOutbox(client, store);

    expect(result.sent).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe("the send step is idempotent", () => {
  it("treats 'nothing new to send' as already sent, so the real reason survives a retry", () => {
    // The server answers this on a second send of a ticket that already went to
    // the barista. Reading it as a failure would overwrite the stock refusal that
    // actually stopped the sale.
    expect(isAlreadySent("مفيش أصناف جديدة تتبعت للباريستا")).toBe(true);
  });
});
