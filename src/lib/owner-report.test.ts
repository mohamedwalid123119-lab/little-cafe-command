import { describe, expect, it } from "vitest";
import { buildOwnerReportText, fitTelegramMessage } from "./owner-report";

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
