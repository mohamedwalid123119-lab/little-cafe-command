import { describe, expect, it } from "vitest";

import {
  buildShiftClosePackHtml,
  buildShiftItemsReportHtml,
  buildShiftReportHtml,
  type ShiftReportInput,
} from "./printing";
import {
  buildShiftItemsReportInput,
  buildShiftReportInput,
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

describe("the paper the two sheets print on", () => {
  const items = built(buildShiftItemsReportInput(summary, context)).input;
  const shift = built(buildShiftReportInput(summary, context)).input;

  it("is an 80mm roll with a 4mm margin and a 64mm sheet inside it", () => {
    for (const html of [buildShiftItemsReportHtml(items), buildShiftReportHtml(shift)]) {
      expect(html).toContain("@page { size: 80mm auto; margin: 4mm; }");
      // 80mm of paper leaves about 72mm printable; 64mm of text leaves 4mm of
      // slack on each side, so no letter sits in the printer's dead edge.
      expect(html).toContain("width: 64mm;");
      expect(html).toContain("margin: 0 auto;");
      expect(html).not.toContain("width: 72mm");
    }
  });

  it("keeps the value column in its own 34% and never lets it wrap", () => {
    for (const html of [buildShiftItemsReportHtml(items), buildShiftReportHtml(shift)]) {
      expect(html).toContain("table-layout: fixed");
      expect(html).toContain("td.amount { width: 34%; text-align: left; font-weight: 700; white-space: nowrap; }");
      expect(html).toContain("td + td { padding-inline-start: 2mm; }");
    }
  });

  it("sends the two close sheets as one job with a page break between them", () => {
    const pack = buildShiftClosePackHtml(shift, items);
    expect(pack).toContain(".sheet-next { break-before: page; page-break-before: always; }");
    expect(pack.match(/width: 64mm;/g)?.length).toBe(1);
  });
});
