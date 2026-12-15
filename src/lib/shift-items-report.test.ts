import { describe, expect, it } from "vitest";

import {
  buildShiftBillsHtml,
  buildShiftClosePackHtml,
  buildShiftItemsReportHtml,
  buildShiftReportHtml,
  type ShiftReportInput,
} from "./printing";
import {
  buildShiftBillsReportInput,
  buildShiftItemsReportInput,
  buildShiftReportInput,
  type ShiftBillsPayload,
  type ShiftSummaryPayload,
} from "./shift-report";

/**
 * A closed shift as the database hands it back: three bills, four items, two
 * employees, and 240 collected against 200 of items because the cafe charges a
 * service and a discount.
 */
const summary: ShiftSummaryPayload = {
  session: {
    id: "3d0a6f7c-0000-4000-8000-000000000001",
    branch_id: "9a7f0000-0000-4000-8000-00000000000b",
    status: "closed",
    opened_at: "2026-12-15T16:00:00.000Z",
    closed_at: "2026-12-15T23:30:00.000Z",
    opening_balance: 0,
    expected_balance: 240,
    closing_balance: 240,
  },
  orders_count: 3,
  sales: 240,
  discount: 10,
  tax: 0,
  service: 50,
  methods: [{ method: "cash", orders_count: 3, total: 240 }],
  drawer: { cash_in: 240, outside: 0, withdrawals: 0, deposits: 0, cash_refunded: 0, expenses: 0 },
  refunds: { count: 0, total: 0 },
  split_bills: { count: 0, total: 0 },
  late_orders: { count: 0, total: 0 },
  unpaid: { count: 0, total: 0 },
  items: [
    { category: "قهوة", name: "كابتشينو - عادي", quantity: 2, unit_price: 60, total: 120 },
    { category: "مياه", name: "مياه صغيرة", quantity: 6, unit_price: 10, total: 60 },
    { category: "شيشة", name: "فاخر + لي طبي", quantity: 1, unit_price: 20, total: 20 },
  ],
  staff: [
    { user_id: "u-1", name: "أحمد", orders_count: 2, items_count: 7, sales: 180 },
    { user_id: "u-2", name: "منى", orders_count: 1, items_count: 2, sales: 60 },
  ],
};

const context = {
  cafeName: "كافيه تجريبي",
  branchName: "الفرع الرئيسي",
  currency: "EGP",
  language: "ar" as const,
  printedAt: "2026-12-15T23:35:00.000Z",
};

function built<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`expected a built sheet, got missing: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

describe("the item sheet a shift close prints second", () => {
  it("lists every item with its count, best-selling first", () => {
    const items = built(buildShiftItemsReportInput(summary, context)).input;
    const html = buildShiftItemsReportHtml(items);

    expect(items.items).toHaveLength(3);
    // Six waters before two cappuccinos before one shisha.
    expect(html.indexOf("مياه صغيرة")).toBeLessThan(html.indexOf("كابتشينو - عادي"));
    expect(html.indexOf("كابتشينو - عادي")).toBeLessThan(html.indexOf("فاخر + لي طبي"));
    expect(html).toContain("6 × 10 EGP");
    expect(html).toContain("2 × 60 EGP");
  });

  it("closes with the total quantity and the total value", () => {
    const html = buildShiftItemsReportHtml(built(buildShiftItemsReportInput(summary, context)).input);
    // 6 + 2 + 1 items, 60 + 120 + 20 of value.
    expect(html).toContain("9 صنف");
    expect(html).toContain("200 EGP");
  });

  it("says the collected sales next to the item value when a discount or service makes them differ", () => {
    const html = buildShiftItemsReportHtml(built(buildShiftItemsReportInput(summary, context)).input);
    expect(html).toContain("المبيعات المحصلة في الوردية");
    expect(html).toContain("240 EGP");
  });

  it("does not repeat the collected sales line when the two agree", () => {
    const flat: ShiftSummaryPayload = { ...summary, sales: 200, discount: 0, service: 0 };
    const html = buildShiftItemsReportHtml(built(buildShiftItemsReportInput(flat, context)).input);
    expect(html).not.toContain("المبيعات المحصلة في الوردية");
  });

  it("prints who sold what, with the count each employee rang up", () => {
    const html = buildShiftItemsReportHtml(built(buildShiftItemsReportInput(summary, context)).input);
    expect(html).toContain("أحمد");
    expect(html).toContain("7 صنف · 2 طلب");
    expect(html).toContain("منى");
    expect(html).toContain("2 صنف · 1 طلب");
  });

  it("prints a shift with no item lines as a shift with nothing sold, not as a failure", () => {
    const old: ShiftSummaryPayload = { ...summary };
    delete old.items;
    delete old.staff;
    const items = built(buildShiftItemsReportInput(old, context)).input;
    expect(items.items).toEqual([]);
    const html = buildShiftItemsReportHtml(items);
    expect(html).toContain("مفيش أصناف مباعة في الوردية دي");
    expect(html).toContain("مفيش تقسيم بالموظفين");
  });

  it("refuses to print a shift that is still open", () => {
    const open: ShiftSummaryPayload = { ...summary, session: { ...summary.session, closed_at: null } };
    const result = buildShiftItemsReportInput(open, context);
    expect(result.ok).toBe(false);
  });

  it("escapes an item name instead of letting it write HTML", () => {
    const hostile: ShiftSummaryPayload = {
      ...summary,
      items: [{ category: "<b>قهوة</b>", name: "<script>alert(1)</script>", quantity: 1, unit_price: 10, total: 10 }],
    };
    const html = buildShiftItemsReportHtml(built(buildShiftItemsReportInput(hostile, context)).input);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("the two sheets a shift close hands the printer", () => {
  it("carries the close sheet first and the item sheet after a page break", () => {
    const shift = built(buildShiftReportInput(summary, context)).input;
    const items = built(buildShiftItemsReportInput(summary, context)).input;
    const pack = buildShiftClosePackHtml(shift, items);

    expect(pack.indexOf("تقرير إغلاق وردية")).toBeGreaterThan(-1);
    expect(pack.indexOf("تقرير مبيعات الأصناف")).toBeGreaterThan(pack.indexOf("تقرير إغلاق وردية"));
    expect(pack).toContain("break-before: page");
    expect(pack).toContain('class="sheet-next"');
  });

  it("leaves the close sheet itself exactly as it printed before", () => {
    const shift = built(buildShiftReportInput(summary, context)).input;
    const items = built(buildShiftItemsReportInput(summary, context)).input;
    const pack = buildShiftClosePackHtml(shift, items);
    const alone = buildShiftReportHtml(shift as ShiftReportInput);
    // Every line of the standalone close sheet is in the pack, in order.
    const body = alone.slice(alone.indexOf("<body>") + 6, alone.indexOf("</body>"));
    expect(pack).toContain(body.trimEnd());
  });
});

describe("the bill-by-bill sheet asked for from the reports page", () => {
  const payload: ShiftBillsPayload = {
    session: { id: "s-1", branch_id: "b-1", status: "closed", opened_at: "2026-12-15T16:00:00.000Z", closed_at: "2026-12-15T23:30:00.000Z" },
    bills: [
      {
        order_number: 141,
        table_label: "24",
        order_type: "dine_in",
        created_at: "2026-12-15T19:15:00.000Z",
        paid_at: "2026-12-15T19:40:00.000Z",
        payment_method: "cash",
        payment_status: "paid",
        status: "completed",
        subtotal: 370,
        discount: 0,
        tax: 0,
        service: 0,
        total: 370,
        refunded_amount: 0,
        cashier: "أحمد",
        items: [
          { name: "كابتشينو - عادي", quantity: 2, unit_price: 80, line_total: 160, notes: "سكر زيادة" },
          { name: "مياه صغيرة", quantity: 1, unit_price: 15, line_total: 15, notes: null },
        ],
      },
      {
        order_number: 142,
        table_label: null,
        order_type: "takeaway",
        created_at: "2026-12-15T20:00:00.000Z",
        paid_at: null,
        payment_method: null,
        payment_status: "unpaid",
        status: "pending",
        subtotal: 25,
        discount: 0,
        tax: 0,
        service: 0,
        total: 25,
        refunded_amount: 0,
        cashier: "منى",
        items: [{ name: "مياه صغيرة", quantity: 1, unit_price: 25, line_total: 25, notes: null }],
      },
    ],
  };

  it("prints every bill with its number, table, lines and total", () => {
    const html = buildShiftBillsHtml(built(buildShiftBillsReportInput(payload, context)).input);
    expect(html).toContain("فاتورة #141");
    expect(html).toContain("طاولة 24");
    expect(html).toContain("2 × 80 EGP");
    expect(html).toContain("سكر زيادة");
    expect(html).toContain("370 EGP");
    expect(html).toContain("فاتورة #142");
    expect(html).toContain("غير محصلة");
    expect(html).toContain("أحمد");
  });

  it("is a page he can read and print, not only a receipt", () => {
    const html = buildShiftBillsHtml(built(buildShiftBillsReportInput(payload, context)).input);
    expect(html).toContain("@media screen");
    expect(html).toContain("اطبع / احفظ PDF");
    expect(html).toContain("@media print { .sheet-actions { display: none; } }");
  });

  it("refuses an open shift, like the other sheets", () => {
    const open: ShiftBillsPayload = { ...payload, session: { ...payload.session, closed_at: null } };
    expect(buildShiftBillsReportInput(open, context).ok).toBe(false);
  });
});
