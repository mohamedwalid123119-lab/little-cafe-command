import { describe, expect, it } from "vitest";
import { buildOwnerReportText, buildShiftReportText, fitTelegramMessage, splitTelegramMessage } from "./owner-report";

const base = {
  cafeName: "كافيه تجريبي",
  currency: "EGP",
  from: "2026-12-08",
  to: "2026-12-08",
  ordersCount: 20,
  totalSales: 2550,
  netSales: 2550,
  fifoCogs: 389.81,
  grossProfit: null,
  netProfit: -12985,
  uncostedItems: 6,
  expensesTotal: 15535,
  refundsAmount: null,
  refundsCount: null,
  topItems: [],
};

describe("owner report text", () => {
  it("shows the margin as an estimate and names how many items lack a cost", () => {
    const text = buildOwnerReportText(base);
    expect(text).toContain("هامش الربح:");
    expect(text).toContain("تقديري");
    expect(text).toContain("6 صنف بدون تكلفة");
  });

  it("shows profit from the report, never as a second deduction of cost of goods", () => {
    const text = buildOwnerReportText(base);
    expect(text).toContain("الربح:");
    expect(text).toContain("المصروفات:");
    expect(text).not.toContain("مجمل الربح");
  });

  it("prints a clean margin when the cost is complete", () => {
    const text = buildOwnerReportText({ ...base, grossProfit: 2160.19, uncostedItems: 0 });
    expect(text).toContain("هامش الربح:");
    expect(text).not.toContain("تقديري");
  });

  it("keeps a long report inside the telegram limit", () => {
    const long = buildOwnerReportText({
      ...base,
      topItems: Array.from({ length: 40 }, (_, i) => ({ name: "صنف " + i, quantity: i })),
    });
    expect(fitTelegramMessage(long).length).toBeLessThanOrEqual(4001);
  });
});

const shift = {
  cafeName: "the king",
  currency: "EGP",
  timeZone: "Africa/Cairo",
  openedAt: "2026-12-15T16:48:39.570928+00:00",
  closedAt: "2026-12-15T16:48:21.155682+00:00",
  ordersCount: 9,
  sales: 710,
  methods: [
    { method: "cash", total: 495, ordersCount: 6 },
    { method: "other", total: 215, ordersCount: 3 },
  ],
  openingBalance: 0,
  expectedBalance: 195,
  closingBalance: 195,
  discount: 0,
  tax: 0,
  drawer: { cash_in: 495, outside: 215, withdrawals: 300, deposits: 0, cash_refunded: 0, expenses: 0 },
  items: [
    { name: "هوت شوكليت", quantity: 3, unit_price: 80, total: 240 },
    { name: "بيبسي", quantity: 3, unit_price: 50, total: 150 },
  ],
  staff: [{ name: "kareem", orders_count: 2, items_count: 2, sales: 125 }],
};

describe("shift close message", () => {
  it("carries the items and the staff, like the two printed sheets", () => {
    const text = buildShiftReportText(shift);
    expect(text).toContain("تقرير تقفيل الوردية — the king");
    expect(text).toContain("المبيعات المحصلة: 710.00 EGP");
    expect(text).toContain("· كاش · 6 طلب: 495.00 EGP");
    expect(text).toContain("· الفرق: مطابق");
    expect(text).toContain("· هوت شوكليت ×3 · 80.00 EGP = 240.00 EGP");
    expect(text).toContain("الإجمالي: 6 صنف · 390.00 EGP");
    expect(text).toContain("· kareem: 2 صنف · 2 طلب · 125.00 EGP");
  });

  it("names what left the drawer, so a wage is not just a withdrawal total", () => {
    const text = buildShiftReportText({
      ...shift,
      drawer: {
        ...shift.drawer,
        withdrawals: 1350,
        lines: [
          { kind: "withdrawal", amount: 300, label: "يومية محمد عز", who: "محمد عز" },
          { kind: "withdrawal", amount: 350, label: "يومية تيجا" },
          { kind: "withdrawal", amount: 350, label: "يومية كريم" },
          { kind: "withdrawal", amount: 350, label: "يومية علي" },
        ],
      },
    });
    expect(text).toContain("اللي خرج من الدرج");
    expect(text).toContain("· يومية محمد عز (محمد عز): 300.00 EGP");
    expect(text).toContain("· يومية علي: 350.00 EGP");
    expect(text).toContain("· الإجمالي: 1,350.00 EGP");
  });

  it("splits a busy shift instead of cutting the report off", () => {
    const items = Array.from({ length: 200 }, (_, i) => ({
      name: "صنف " + i,
      quantity: 1,
      unit_price: 50,
      total: 50,
    }));
    const parts = splitTelegramMessage(buildShiftReportText({ ...shift, items }));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(3900);
    expect(parts.join("\n")).toContain("صنف 199");
    expect(parts.join("\n")).toContain("الموظفين");
  });
});
