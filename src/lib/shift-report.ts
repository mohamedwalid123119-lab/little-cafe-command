import type {
  CafePrintSettings,
  ShiftBillDetail,
  ShiftBillsReportInput,
  ShiftItemsReportInput,
  ShiftReportInput,
} from "@/lib/printing";

/**
 * What public.shift_summary returns: a shift's own figures, added up by the
 * database from its orders, payments, refunds and cash movements.
 *
 * It takes a session id, not a date range, and it reads the rows as they stand
 * now, so the same call answers for a shift that closed days ago on a device
 * that never saw it.
 */
export type ShiftSummaryPayload = {
  session: {
    id: string;
    branch_id: string;
    status: string;
    opened_at: string;
    closed_at: string | null;
    opening_balance: number;
    expected_balance: number | null;
    closing_balance: number | null;
  };
  orders_count: number;
  sales: number;
  discount: number;
  tax: number;
  service?: number;
  methods: Array<{ method: string; orders_count: number; total: number }>;
  drawer: {
    cash_in: number;
    outside: number;
    withdrawals: number;
    deposits: number;
    cash_refunded: number;
    /** Cash expenses paid out of this shift's drawer. */
    expenses?: number;
  };
  refunds: { count: number; total: number };
  split_bills: { count: number; total: number };
  late_orders: { count: number; total: number };
  unpaid: { count: number; total: number };
  /**
   * Every item sold in the shift, added up by the database from the same bills
   * the close sheet counts as paid. Absent on an answer from before the item
   * sheet existed, so the sheet says so instead of printing nothing.
   */
  items?: Array<{ category?: string | null; name: string; quantity: number; unit_price: number; total: number }>;
  /** Who rang up the shift's bills, with the count and value each sold. */
  staff?: Array<{ user_id?: string | null; name: string; orders_count?: number; items_count: number; sales?: number }>;
};

/** The cafe's own identity for the sheet: the same values the till prints with. */
export type ShiftReportContext = {
  cafeName: string;
  branchName?: string;
  currency: string;
  language?: "ar" | "en";
  settings?: CafePrintSettings | null;
  /** Fixed for tests; the till leaves it to the moment of printing. */
  printedAt?: string;
};

export type ShiftReportBuild =
  { ok: true; input: ShiftReportInput } | { ok: false; missing: string[] };

/**
 * What the drawer difference is, from the two numbers the shift saved: the
 * balance the cashier counted and the balance the database expected.
 */
export function shiftVariance(summary: ShiftSummaryPayload): number | null {
  const counted = summary.session.closing_balance;
  const expected = summary.session.expected_balance;
  if (counted == null || expected == null) return null;
  return Math.round((Number(counted) - Number(expected)) * 100) / 100;
}

/**
 * What a shift collected, split by where the money went, next to the drawer the
 * database expects.
 *
 * Only the cash half can ever be counted in the drawer, so the close screen has
 * to show both halves together: a cashier who collected 500 on a card and sees
 * an empty drawer needs to read that the 500 is outside the drawer, not missing.
 * A negative expectation means money left the drawer that the till never took in
 * (a withdrawal or a cash expense), and no count can match it.
 */
export type DrawerFigures = {
  cashCollected: number;
  outsideCollected: number;
  expected: number;
  negativeExpected: boolean;
};

export function drawerFigures(summary: ShiftSummaryPayload): DrawerFigures {
  const expected = Number(summary?.session?.expected_balance ?? 0);
  return {
    cashCollected: Number(summary?.drawer?.cash_in ?? 0),
    outsideCollected: Number(summary?.drawer?.outside ?? 0),
    expected,
    negativeExpected: expected < 0,
  };
}

/**
 * A saved shift turned into the sheet the till prints when the shift closes.
 *
 * Everything the report shows is in the shift_summary answer, so a shift from
 * last week reprints on any device exactly as the till printed it, from the same
 * database rows. When a saved shift does not carry something the sheet needs,
 * this names it instead of printing a zero in its place: a zero in the drawer
 * column is a claim about the money, and a missing number is not.
 */
export function buildShiftReportInput(
  summary: ShiftSummaryPayload,
  context: ShiftReportContext,
): ShiftReportBuild {
  const session = summary?.session;
  const missing: string[] = [];

  if (!session) return { ok: false, missing: ["الوردية نفسها (shift_summary ما رجعش بيانات)"] };

  if (session.closed_at == null) missing.push("وقت الإغلاق (closed_at) — الوردية لسه مفتوحة");
  if (session.closing_balance == null) missing.push("رصيد الإغلاق المعدود (closing_balance)");
  if (session.expected_balance == null) missing.push("الرصيد المتوقع في الدرج (expected_balance)");
  if (session.opening_balance == null) missing.push("رصيد الفتح (opening_balance)");
  if (missing.length) return { ok: false, missing };

  const closedAt = session.closed_at as string;
  const variance = shiftVariance(summary);

  const input: ShiftReportInput = {
    cafeName: context.cafeName,
    ...(context.branchName ? { branchName: context.branchName } : {}),
    currency: context.currency,
    ...(context.language ? { language: context.language } : {}),
    ...(context.settings ? { settings: context.settings } : {}),
    openedAt: session.opened_at ?? closedAt,
    closedAt,
    ordersCount: Number(summary.orders_count ?? 0),
    sales: Number(summary.sales ?? 0),
    discount: Number(summary.discount ?? 0),
    tax: Number(summary.tax ?? 0),
    service: Number(summary.service ?? 0),
    methods: (summary.methods ?? []).map((row) => ({
      method: row.method,
      total: Number(row.total ?? 0),
      orders_count: Number(row.orders_count ?? 0),
    })),
    openingBalance: Number(session.opening_balance),
    expected: Number(session.expected_balance),
    counted: Number(session.closing_balance),
    variance,
    withdrawals: Number(summary.drawer?.withdrawals ?? 0),
    deposits: Number(summary.drawer?.deposits ?? 0),
    cashRefunded: Number(summary.drawer?.cash_refunded ?? 0),
    cashExpenses: Number(summary.drawer?.expenses ?? 0),
    refundsTotal: Number(summary.refunds?.total ?? 0),
    unpaidCount: Number(summary.unpaid?.count ?? 0),
    unpaidTotal: Number(summary.unpaid?.total ?? 0),
    splitCount: Number(summary.split_bills?.count ?? 0),
    splitTotal: Number(summary.split_bills?.total ?? 0),
    lateCount: Number(summary.late_orders?.count ?? 0),
    lateTotal: Number(summary.late_orders?.total ?? 0),
    ...(context.printedAt ? { printedAt: context.printedAt } : {}),
  };

  return { ok: true, input };
}

/**
 * A saved shift turned into the second sheet of the close: what was sold, and
 * who sold it.
 *
 * It reads the same shift_summary answer the close sheet reads, so the two
 * sheets always agree, and it works for a shift that closed days ago on a
 * device that never saw it. A shift with no item lines is not a reason to
 * refuse the paper: the sheet prints that nothing was sold, because that is
 * what the shift says.
 */
export function buildShiftItemsReportInput(
  summary: ShiftSummaryPayload,
  context: ShiftReportContext,
): { ok: true; input: ShiftItemsReportInput } | { ok: false; missing: string[] } {
  const session = summary?.session;
  if (!session) return { ok: false, missing: ["الوردية نفسها (shift_summary ما رجعش بيانات)"] };
  const missing: string[] = [];
  if (session.closed_at == null) missing.push("وقت الإغلاق (closed_at) — الوردية لسه مفتوحة");
  if (missing.length) return { ok: false, missing };

  return {
    ok: true,
    input: {
      cafeName: context.cafeName,
      ...(context.branchName ? { branchName: context.branchName } : {}),
      currency: context.currency,
      ...(context.language ? { language: context.language } : {}),
      ...(context.settings ? { settings: context.settings } : {}),
      openedAt: session.opened_at ?? (session.closed_at as string),
      closedAt: session.closed_at as string,
      items: (summary.items ?? []).map((row) => ({
        category: row.category ?? null,
        name: String(row.name ?? ""),
        quantity: Number(row.quantity ?? 0),
        unit_price: Number(row.unit_price ?? 0),
        total: Number(row.total ?? 0),
      })),
      staff: (summary.staff ?? []).map((row) => ({
        name: String(row.name ?? ""),
        orders_count: Number(row.orders_count ?? 0),
        items_count: Number(row.items_count ?? 0),
        sales: Number(row.sales ?? 0),
      })),
      collectedSales: Number(summary.sales ?? 0),
      ...(context.printedAt ? { printedAt: context.printedAt } : {}),
    },
  };
}

/** What public.shift_bills returns: every bill of a shift with its lines. */
export type ShiftBillsPayload = {
  session: { id: string; branch_id: string; status: string; opened_at: string; closed_at: string | null };
  bills: ShiftBillDetail[];
};

/**
 * A saved shift turned into the bill-by-bill sheet. This is the report the owner
 * asks for, not one the close prints, so it is built on demand from the shift's
 * own bills and reads the same way on paper and in a tab.
 */
export function buildShiftBillsReportInput(
  payload: ShiftBillsPayload,
  context: ShiftReportContext,
): { ok: true; input: ShiftBillsReportInput } | { ok: false; missing: string[] } {
  const session = payload?.session;
  if (!session) return { ok: false, missing: ["الوردية نفسها (shift_bills ما رجعش بيانات)"] };
  const missing: string[] = [];
  if (session.closed_at == null) missing.push("وقت الإغلاق (closed_at) — الوردية لسه مفتوحة");
  if (missing.length) return { ok: false, missing };

  return {
    ok: true,
    input: {
      cafeName: context.cafeName,
      ...(context.branchName ? { branchName: context.branchName } : {}),
      currency: context.currency,
      ...(context.language ? { language: context.language } : {}),
      ...(context.settings ? { settings: context.settings } : {}),
      openedAt: session.opened_at,
      closedAt: session.closed_at as string,
      bills: (payload.bills ?? []).map((bill) => ({
        ...bill,
        items: (bill.items ?? []).map((line) => ({
          name: String(line.name ?? ""),
          quantity: Number(line.quantity ?? 0),
          unit_price: Number(line.unit_price ?? 0),
          line_total: Number(line.line_total ?? 0),
          notes: line.notes ?? null,
        })),
      })),
      ...(context.printedAt ? { printedAt: context.printedAt } : {}),
    },
  };
}
