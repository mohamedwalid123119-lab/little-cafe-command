import { describe, expect, it } from "vitest";
import { buildCafePrintHtml, escapePrintHtml } from "./printing";

const order = {
  orderNumber: 42,
  orderType: "dine_in",
  tableLabel: "7",
  createdAt: "2026-12-02T10:30:00.000Z",
  notes: "بدون سكر",
  subtotal: 120,
  discount: 10,
  tax: 15.4,
  total: 125.4,
  paymentMethod: "cash",
  items: [
    { name: "لاتيه", quantity: 2, unitPrice: 60, lineTotal: 120, notes: "حليب خالي اللاكتوز" },
  ],
};

describe("cafe print templates", () => {
  it("escapes user-controlled content before inserting it into HTML", () => {
    expect(escapePrintHtml('<script>alert("x")</script>')).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    );
  });

  it("builds a customer receipt with totals and payment method", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      order,
    });

    expect(html).toContain("فاتورة مبيعات");
    expect(html).toContain("قبل الخصم");
    expect(html).toContain("طريقة الدفع");
    expect(html).toContain("125.4");
    expect(html).toContain("كاش");
    expect(html).toContain("لاتيه");
  });

  it("builds a preparation ticket without customer payment details or prices", () => {
    const html = buildCafePrintHtml({
      kind: "barista_ticket",
      cafeName: "CAFE OS",
      currency: "EGP",
      order,
    });

    expect(html).toContain("تذكرة تحضير للباريستا");
    expect(html).toContain("لاتيه");
    expect(html).toContain("حليب خالي اللاكتوز");
    expect(html).not.toContain("طريقة الدفع");
    expect(html).not.toContain("قبل الخصم");
    expect(html).not.toContain("125.4");
    expect(html).not.toContain("EGP");
  });

  it("builds an English receipt with left-to-right layout and translated labels", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      language: "en",
      order,
    });

    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(html).toContain("Sales receipt");
    expect(html).toContain("Subtotal");
    expect(html).toContain("Payment method");
    expect(html).toContain("Cash");
    expect(html).toContain("Order number");
  });

  it("escapes cafe, item, and note content in both document types", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "<img src=x onerror=alert(1)>",
      currency: "EGP",
      order: {
        ...order,
        notes: "<svg onload=alert(1)>",
        items: [{ ...order.items[0], name: "<script>bad()</script>" }],
      },
    });

    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).toContain("&lt;svg onload=alert(1)&gt;");
    expect(html).not.toContain("<script>bad()");
  });
});
