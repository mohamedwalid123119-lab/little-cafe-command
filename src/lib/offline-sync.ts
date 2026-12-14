// The till's queue, wired to the real database.
//
// Everything the outbox needs from the outside world lives here, so the replay
// itself stays a plain function that can be tested without a browser.

import { supabase } from "@/integrations/supabase/client";
import { listSales, patchSale } from "./offline-sales";
import { listShifts, patchShift } from "./offline-shifts";
import {
  drainOutbox,
  type OutboxClient,
  type OutboxResult,
  type OutboxStore,
} from "./offline-outbox";

type QueryResult = { data: Record<string, unknown> | null; error: { message: string } | null };

type QueryBuilder = Promise<QueryResult> & {
  select: (columns: string) => QueryBuilder;
  eq: (column: string, value: unknown) => QueryBuilder;
  order: (column: string, options: { ascending: boolean }) => QueryBuilder;
  limit: (count: number) => QueryBuilder;
  maybeSingle: () => Promise<QueryResult>;
  single: () => Promise<QueryResult>;
  insert: (values: Record<string, unknown>) => QueryBuilder;
};

type Db = {
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  from: (table: string) => QueryBuilder;
  auth: { getUser: () => Promise<{ data: { user: { id: string } | null } }> };
};

const db = supabase as unknown as Db;

const store: OutboxStore = {
  shifts: listShifts,
  sales: listSales,
  saveShift: patchShift,
  saveSale: patchSale,
};

const client: OutboxClient = {
  rpc: (name, args) => db.rpc(name, args),
  async openSession(branchId) {
    const { data, error } = await db
      .from("cash_sessions")
      .select("id, opened_at")
      .eq("branch_id", branchId)
      .eq("status", "open")
      .order("opened_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as { id: string; opened_at: string };
    return { id: row.id, openedAt: row.opened_at };
  },
  async insertSession(input) {
    const { data: auth } = await db.auth.getUser();
    const userId = auth.user?.id;
    if (!userId) throw new Error("يجب تسجيل الدخول أولاً");
    const { data: branch, error: branchError } = await db
      .from("branches")
      .select("tenant_id")
      .eq("id", input.branchId)
      .maybeSingle();
    if (branchError) throw branchError;
    if (!branch) throw new Error("الفرع غير موجود");
    const branchRow = branch as { tenant_id: string };
    const { data, error } = await db
      .from("cash_sessions")
      .insert({
        tenant_id: input.tenantId ?? branchRow.tenant_id,
        branch_id: input.branchId,
        opening_balance: input.openingBalance,
        status: "open",
        opened_by: userId,
        opened_at: input.openedAt,
      })
      .select("id")
      .single();
    if (error) throw error;
    if (!data) throw new Error("تعذر فتح الوردية على السيرفر");
    return (data as { id: string }).id;
  },
};

/**
 * Writes the stock conflicts the till is holding to the server, so the owner sees
 * a sale two tills fought over without having to stand at that till. Best effort:
 * a database without the table yet keeps selling, and the till still shows the
 * conflict on its own screen.
 */
async function recordStockConflicts(): Promise<void> {
  const sales = await listSales();
  for (const sale of sales.filter((row) => row.status === "needs_stock")) {
    const name = sale.error?.match(/مخزون غير كافٍ:\s*(.+?)\s*—/)?.[1] ?? null;
    const balance = sale.error?.match(/الرصيد المتاح\s*(-?\d+(?:\.\d+)?)/)?.[1] ?? null;
    const { error } = await db.from("offline_stock_conflicts").insert({
      tenant_id: sale.tenantId,
      branch_id: sale.branchId,
      device_id: sale.deviceId,
      local_number: sale.localNumber,
      sale_total: sale.total,
      payment_method: sale.method,
      ingredient_name: name,
      balance: balance === null ? null : Number(balance),
      server_error: sale.error,
      status: "open",
    });
    if (error && !/duplicate key|uniq/i.test(error.message)) {
      console.warn("stock conflict not recorded", error.message);
    }
  }
}

/** Replays the till's queue. Safe to call on every reconnect and on a timer. */
export async function syncOutbox(): Promise<OutboxResult> {
  const result = await drainOutbox(client, store, {
    isOnline: () => (typeof navigator === "undefined" ? true : navigator.onLine),
  });
  try {
    await recordStockConflicts();
  } catch (error) {
    console.warn("stock conflicts: write failed", error);
  }
  return result;
}
