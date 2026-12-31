import { describe, expect, it } from "vitest";

import { buildShiftReportHtml, type ShiftReportInput } from "./printing";
import { buildShiftReportInput, drawerFigures, shiftVariance, type ShiftSummaryPayload } from "./shift-report";

/**
 * A closed shift whose drawer adds up: 500 opening + 1500 cash + 90 deposits
 * - 200 withdrawals - 100 cash refunded = 1790 expected, and the cashier counted
 * 1780, so the sheet has to say عجز 10.
 */
const summary: ShiftSummaryPayload = {
  session: {
    id: "3d0a6f7c-0000-4000-8000-000000000001",
    branch_id: "9a7f0000-0000-4000-8000-00000000000b",
    status: "closed",
    opened_at: "2026-12-09T06:00:00.000Z",
    closed_at: "2026-12-09T18:00:00.000Z",
    opening_balance: 500,
    expected_balance: 1790,
    closing_balance: 1780,
  },
  orders_count: 12,
  sales: 2000,
  discount: 25,
  tax: 140,
  methods: [
    { method: "cash", orders_count: 8, total: 1500 },
    { method: "instapay", orders_count: 3, total: 350 },
    { method: "card", orders_count: 1, total: 150 },
  ],
  drawer: { cash_in: 1500, outside: 500, withdrawals: 200, deposits: 90, cash_refunded: 100, expenses: 0 },
  refunds: { count: 2, total: 100 },
  split_bills: { count: 1, total: 120 },
  late_orders: { count: 1, total: 60 },
  unpaid: { count: 3, total: 240 },
};

const context = {
  cafeName: "كافيه تجريبي",
  branchName: "الفرع الرئيسي",
  currency: "EGP",
  language: "ar" as const,
  printedAt: "2026-12-09T18:05:00.000Z",
};

/**
 * What the till hands the sheet at close, written out the way app.pos.tsx maps
 * the same shift_summary answer. The reprint must land on exactly this.
 */
const tillInput: ShiftReportInput = {
  cafeName: context.cafeName,
  branchName: context.branchName,
  currency: context.currency,
  language: context.language,
  openedAt: summary.session.opened_at,
  closedAt: summary.session.closed_at as string,
  ordersCount: 12,
  sales: 2000,
  discount: 25,
  tax: 140,
  service: 0,
  methods: [
    { method: "cash", total: 1500, orders_count: 8 },
    { method: "instapay", total: 350, orders_count: 3 },
    { method: "card", total: 150, orders_count: 1 },
  ],
  openingBalance: 500,
  expected: 1790,
  counted: 1780,
  variance: -10,
  withdrawals: 200,
  deposits: 90,
  cashRefunded: 100,
  cashExpenses: 0,
  refundsTotal: 100,
  unpaidCount: 3,
  unpaidTotal: 240,
  splitCount: 1,
  splitTotal: 120,
  lateCount: 1,
  lateTotal: 60,
  printedAt: context.printedAt,
};

describe("a shift report rebuilt from saved data", () => {
  it("reads every line off the saved shift, not off anything the till was holding", () => {
    const built = buildShiftReportInput(summary, context);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input).toEqual(tillInput);
  });

  it("prints the same sheet the till prints at close", () => {
    const built = buildShiftReportInput(summary, context);
    if (!built.ok) throw new Error("the saved shift should build");
    expect(buildShiftReportHtml(built.input)).toBe(buildShiftReportHtml(tillInput));
  });

  it("carries the drawer lines, the method breakdown and the refund netting", () => {
    const built = buildShiftReportInput(summary, context);
    if (!built.ok) throw new Error("the saved shift should build");
    const html = buildShiftReportHtml(built.input);
    expect(html).toContain("تقرير إغلاق وردية");
    expect(html).toContain("المتوقع في الدرج");
    expect(html).toContain("1,790 EGP");
    expect(html).toContain("مرتجع نقدي");
    expect(html).toContain("مرتجع نقدي");
    expect(html).toContain("إنستا باي");
    expect(html).toContain("المعدود فعليًا");
    expect(html).toContain("1,780 EGP");
  });

  it("names the difference عجز when the drawer is short and زيادة when it is over", () => {
    const short = buildShiftReportInput(summary, context);
    if (!short.ok) throw new Error("the saved shift should build");
    const shortHtml = buildShiftReportHtml(short.input);
    expect(shortHtml).toContain("عجز");
    expect(shortHtml).toContain("عجز 10 EGP");
    expect(shortHtml).not.toContain("زيادة");

    const over = buildShiftReportInput(
      { ...summary, session: { ...summary.session, closing_balance: 1805 } },
      context,
    );
    if (!over.ok) throw new Error("the saved shift should build");
    expect(buildShiftReportHtml(over.input)).toContain("زيادة");
  });

  it("says matched instead of a sign when the drawer agrees", () => {
    const built = buildShiftReportInput(
      { ...summary, session: { ...summary.session, closing_balance: 1790 } },
      context,
    );
    if (!built.ok) throw new Error("the saved shift should build");
    expect(buildShiftReportHtml(built.input)).toContain("مطابق");
    expect(
      shiftVariance({ ...summary, session: { ...summary.session, closing_balance: 1790 } }),
    ).toBe(0);
  });

  it("names what a saved shift is missing instead of printing a zero in its place", () => {
    const stillOpen = buildShiftReportInput(
      {
        ...summary,
        session: {
          ...summary.session,
          status: "open",
          closed_at: null,
          closing_balance: null,
          expected_balance: null,
        },
      },
      context,
    );
    expect(stillOpen.ok).toBe(false);
    if (stillOpen.ok) return;
    expect(stillOpen.missing.join(" | ")).toContain("closed_at");
    expect(stillOpen.missing.join(" | ")).toContain("closing_balance");
    expect(stillOpen.missing.join(" | ")).toContain("expected_balance");

    const noData = buildShiftReportInput(undefined as unknown as ShiftSummaryPayload, context);
    expect(noData.ok).toBe(false);
  });

  it("keeps a rounded difference to the piastre", () => {
    expect(
      shiftVariance({ ...summary, session: { ...summary.session, closing_balance: 1780.005 } }),
    ).toBe(-9.99);
  });

  it("names every line that left the drawer, with its total", () => {
    const withWages: ShiftSummaryPayload = {
      ...summary,
      drawer: {
        ...summary.drawer,
        withdrawals: 1350,
        lines: [
          { kind: "withdrawal", amount: 300, label: "يومية محمد عز", who: "محمد عز" },
          { kind: "withdrawal", amount: 350, label: "يومية تيجا" },
          { kind: "withdrawal", amount: 350, label: "يومية كريم" },
          { kind: "withdrawal", amount: 350, label: "يومية علي" },
          { kind: "expense", amount: 60, label: "بن" },
        ],
      },
    };
    const built = buildShiftReportInput(withWages, context);
    if (!built.ok) throw new Error("the saved shift should build");
    const html = buildShiftReportHtml(built.input);
    expect(html).toContain("يومية محمد عز");
    expect(html).toContain("يومية علي");
    expect(html).toContain("بن");
    expect(html).toContain("اللي خرج من الدرج");
    expect(html).toContain("الإجمالي");
    expect(html).toContain("1,410 EGP");
  });

  it("prints the cash expense the drawer paid out instead of hiding it in the gap", () => {
    const withExpense: ShiftSummaryPayload = {
      ...summary,
      session: { ...summary.session, expected_balance: 1490 },
      drawer: { ...summary.drawer, expenses: 300 },
    };
    const built = buildShiftReportInput(withExpense, context);
    if (!built.ok) throw new Error("the saved shift should build");
    const html = buildShiftReportHtml(built.input);
    expect(html).toContain("مصروفات من الدرج");
    expect(html).toContain("300 EGP");
  });
});

describe("what a shift collected, split by where the money went", () => {
  it("reads both halves off the shift summary", () => {
    expect(drawerFigures(summary)).toEqual({
      cashCollected: 1500,
      outsideCollected: 500,
      expected: 1790,
      negativeExpected: false,
    });
  });

  it("flags a drawer that expects less than nothing", () => {
    const overdrawn = {
      ...summary,
      session: { ...summary.session, expected_balance: -300 },
      drawer: { ...summary.drawer, cash_in: 0, outside: 215 },
    };
    const figures = drawerFigures(overdrawn);
    expect(figures.cashCollected).toBe(0);
    expect(figures.outsideCollected).toBe(215);
    expect(figures.expected).toBe(-300);
    expect(figures.negativeExpected).toBe(true);
  });

  it("survives a summary that has not arrived yet", () => {
    const empty = { session: {} } as unknown as ShiftSummaryPayload;
    expect(drawerFigures(empty)).toEqual({
      cashCollected: 0,
      outsideCollected: 0,
      expected: 0,
      negativeExpected: false,
    });
  });
});

describe("percentage discounts on the close sheet", () => {
  const withPercent: ShiftReportInput = {
    ...tillInput,
    discount: 90.25,
    discountAmountPart: 25,
    discountPercentPart: 65.25,
    discountPercentBills: 2,
  };

  it("names the percentage part next to the fixed one", () => {
    const html = buildShiftReportHtml(withPercent);
    expect(html).toContain("خصم نسبة %");
    expect(html).toContain("خصم مبلغ ثابت");
    expect(html).toContain("65.25 EGP");
    expect(html).toContain("25 EGP");
  });

  it("a shift with fixed discounts only prints the sheet it always printed", () => {
    const html = buildShiftReportHtml(tillInput);
    expect(html).not.toContain("خصم نسبة %");
    expect(html).toContain("خصم");
  });

  it("the summary's split reaches the sheet through buildShiftReportInput", () => {
    const built = buildShiftReportInput(
      { ...summary, discount: 90.25, discount_amount_part: 25, discount_percent_part: 65.25, discount_percent_bills: 2 },
      context,
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.discountPercentPart).toBe(65.25);
    expect(built.input.discountAmountPart).toBe(25);
    expect(built.input.discountPercentBills).toBe(2);
  });

  it("a summary without the split carries none, so the sheet stays as it was", () => {
    const built = buildShiftReportInput(summary, context);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.discountPercentBills).toBeUndefined();
  });
});
