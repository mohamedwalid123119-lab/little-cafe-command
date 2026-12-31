import { describe, expect, it } from "vitest";
import { buildCafePrintHtml, buildRefundSlipHtml, buildShiftReportHtml, escapePrintHtml } from "./printing";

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

  it("builds a customer receipt with the boxed grid, the net frame and the payment state", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      order,
    });

    expect(html).toContain("فاتورة مبيعات");
    expect(html).toContain("الصافي");
    expect(html).toContain("125.40");
    expect(html).toContain("مدفوعة — كاش");
    expect(html).toContain("لاتيه");
    // One line per item: fixed column widths let a long name truncate instead of wrapping.
    expect(html).toContain("<colgroup>");
    expect(html).toContain("table-layout: fixed");
  });

  it("prints no identity block when the owner filled none of it", () => {
    const html = buildCafePrintHtml({
      kind: "customer_bill",
      cafeName: "CAFE OS",
      currency: "EGP",
      order,
    });

    expect(html).not.toContain('class="logo"');
    expect(html).not.toContain("<svg");
    expect(html).not.toContain('class="contacts"');
    expect(html).toContain("غير مدفوعة — التحصيل في الكاشير");
  });

  it("prints the logo, the QR, the phone and the Instagram handle when they are set", () => {
    const html = buildCafePrintHtml({
      kind: "customer_bill",
      cafeName: "CAFE OS",
      currency: "EGP",
      order,
      settings: {
        header_phone: "0100 123 4567",
        logo_data_url: "data:image/png;base64,AAAA",
        qr_target_url: "https://instagram.com/littlecafe",
        instagram_handle: "littlecafe",
      },
    });

    expect(html).toContain('class="logo"');
    expect(html).toContain("<svg");
    expect(html).toContain("امسح القائمة");
    expect(html).toContain("@littlecafe");
    expect(html).toContain("0100 123 4567");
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
    expect(html).not.toContain("الصافي");
    expect(html).not.toContain("125.4");
    expect(html).not.toContain("EGP");
  });

  it("prints every method and its amount on a bill paid in more than one", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      order: {
        ...order,
        paymentMethod: "split",
        paymentParts: [
          { method: "cash", amount: 50 },
          { method: "instapay", amount: 75.4 },
        ],
      },
    });

    expect(html).toContain("مدفوعة — مقسومة");
    expect(html).toContain("التوزيع");
    expect(html).toContain("كاش 50.00 + إنستا باي 75.40");
  });

  it("prints no breakdown on a bill paid in one method", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      order: { ...order, paymentParts: [{ method: "cash", amount: 125.4 }] },
    });

    expect(html).toContain("مدفوعة — كاش");
    expect(html).not.toContain("التوزيع");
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
    expect(html).toContain("Net");
    expect(html).toContain("Paid — Cash");
    expect(html).toContain("Order");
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

  it("prints the refund and the net after it on the customer's paper", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      order: { ...order, refundedAmount: 25 },
    });

    expect(html).toContain("مرتجع");
    expect(html).toContain("-25.00");
    expect(html).toContain("الصافي بعد المرتجع");
    expect(html).toContain("100.40");
  });

  it("leaves a bill with no refund exactly as it printed before", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      order: { ...order, refundedAmount: 0 },
    });

    expect(html).not.toContain("الصافي بعد المرتجع");
  });

  it("builds a refund slip naming the bill, the item, the amount and the reason", () => {
    const html = buildRefundSlipHtml({
      cafeName: "CAFE OS",
      currency: "EGP",
      orderNumber: 42,
      tableLabel: "7",
      refundedAt: "2026-12-02T11:00:00.000Z",
      amount: 25,
      reason: "إلغاء صنف بطلب المالك",
      restocked: true,
      items: [{ name: "لاتيه", quantity: 1, amount: 25 }],
    });

    expect(html).toContain("إيصال مرتجع");
    expect(html).toContain("إلغاء صنف بطلب المالك");
    expect(html).toContain("25.00");
    expect(html).toContain("تم إرجاع المخزون");
  });
});

describe("discount kind on the paper", () => {
  it("a percentage bill names its percentage next to the amount", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      order: { ...order, discount: 12, discountPercent: 10 },
    });
    expect(html).toContain("خصم 10%");
    expect(html).toContain("12.00");
  });

  it("a fixed discount prints exactly the label it always printed", () => {
    const html = buildCafePrintHtml({
      kind: "receipt",
      cafeName: "CAFE OS",
      currency: "EGP",
      order: { ...order, discount: 12 },
    });
    expect(html).toContain(">خصم<");
    expect(html).not.toContain("خصم 10%");
  });

  it("a fractional percentage keeps its fraction", () => {
    const html = buildCafePrintHtml({
      kind: "customer_bill",
      cafeName: "CAFE OS",
      currency: "EGP",
      order: { ...order, discount: 36.25, discountPercent: 12.5 },
    });
    expect(html).toContain("خصم 12.5%");
  });
});
