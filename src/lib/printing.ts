export type CafePrintKind = "receipt" | "barista_ticket";

export type CafePrintOrder = {
  orderNumber: number | string;
  orderType: string;
  tableLabel: string | null;
  createdAt: string;
  notes: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paymentMethod: string | null;
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    notes: string | null;
  }>;
};

export function escapePrintHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

function brandMark(): string {
  return `<div class="brand-lockup" aria-label="CAFE OS">
    <span class="brand-symbol" aria-hidden="true">C</span>
    <span class="brand-name">CAFE OS</span>
  </div>`;
}

function money(value: number, currency: string): string {
  return `${Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${escapePrintHtml(currency)}`;
}

export function buildCafePrintHtml({
  kind,
  cafeName,
  currency,
  language,
  order,
}: {
  kind: CafePrintKind;
  cafeName: string;
  currency: string;
  order: CafePrintOrder;
  language?: "ar" | "en";
}): string {
  const isReceipt = kind === "receipt";
  const isArabic = language !== "en";
  const tr = (ar: string, en: string) => isArabic ? ar : en;
  // The type is the type; the table is its own line, so a dine-in ticket never
  // reads «نوع الطلب: ترابيزة 10».
  const orderType = order.orderType === "takeaway"
    ? tr("تيك أواي", "Takeaway")
    : order.orderType === "delivery"
      ? tr("دليفري", "Delivery")
      : tr("صالة", "Dine-in");
  const createdAt = new Date(order.createdAt).toLocaleString(isArabic ? "ar-EG" : "en-US", {
    dateStyle: "short",
    timeStyle: "short",
  });
  // The barista works off the paper, so notes get their own block with a ruled
  // line to write on when there are none.
  const itemNotes = order.items
    .filter((item) => item.notes && String(item.notes).trim().length > 0)
    .map((item) => `<p><b>${escapePrintHtml(item.name)}:</b> ${escapePrintHtml(item.notes)}</p>`)
    .join("");
  const notesHtml = [
    order.notes && String(order.notes).trim().length > 0
      ? `<p><b>${tr("الطلب", "Order")}:</b> ${escapePrintHtml(order.notes)}</p>`
      : "",
    itemNotes,
  ].join("");
  const notesSection = `<section class="notes-block">
    <h3>${tr("ملاحظات", "Notes")}</h3>
    ${notesHtml || `<div class="rule"></div>`}
  </section>`;
  const items = order.items.map((item) => `
    <tr>
      <td>
        <strong>${escapePrintHtml(item.name)}</strong>
        ${item.notes ? `<small class="note">${escapePrintHtml(item.notes)}</small>` : ""}
      </td>
      <td class="qty">${escapePrintHtml(item.quantity)}</td>
      ${isReceipt ? `<td class="amount">${money(item.lineTotal, currency)}</td>` : ""}
    </tr>`).join("");
  const paymentLabel = order.paymentMethod === "cash"
    ? tr("كاش", "Cash")
    : order.paymentMethod === "card"
      ? tr("بطاقة", "Card")
      : order.paymentMethod === "wallet"
        ? tr("محفظة", "Wallet")
        : order.paymentMethod === "bank_transfer"
          ? tr("تحويل بنكي", "Bank transfer")
          : order.paymentMethod ?? tr("غير محدد", "Unspecified");
  const totals = isReceipt ? `
    <section class="totals">
      <div><span>${tr("قبل الخصم", "Subtotal")}</span><b>${money(order.subtotal, currency)}</b></div>
      <div><span>${tr("الخصم", "Discount")}</span><b>${money(order.discount, currency)}</b></div>
      <div><span>${tr("الضريبة", "Tax")}</span><b>${money(order.tax, currency)}</b></div>
      <div class="grand"><span>${tr("الإجمالي", "Total")}</span><b>${money(order.total, currency)}</b></div>
      <div><span>${tr("طريقة الدفع", "Payment method")}</span><b>${escapePrintHtml(paymentLabel)}</b></div>
    </section>` : "";
  return `<!doctype html>
<html lang="${isArabic ? "ar" : "en"}" dir="${isArabic ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${tr(isReceipt ? "فاتورة" : "تذكرة تحضير", isReceipt ? "Receipt" : "Preparation ticket")} #${escapePrintHtml(order.orderNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body { width: 74mm; margin: 0 auto; color: #111; background: #fff; font: 12px/1.55 Arial, sans-serif; }
  .brand-lockup { display: flex; align-items: center; justify-content: center; gap: 6px; margin: 0 auto 8px; direction: ltr; color: #111; }
  .brand-symbol { display: inline-flex; width: 25px; height: 25px; align-items: center; justify-content: center; border: 1.5px solid #a7833e; border-radius: 7px; color: #a7833e; font: 700 16px/1 Arial, sans-serif; }
  .brand-name { font: 800 13px/1 Arial, sans-serif; letter-spacing: 1.8px; }
  header { text-align: center; border-bottom: 1px dashed #333; padding: 0 0 10px; margin-bottom: 10px; }
  h1 { font-size: 19px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 8px 0; }
  p { margin: 3px 0; }
  .meta { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px dashed #aaa; padding: 5px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { padding: 6px 2px; border-bottom: 1px dashed #bbb; text-align: ${isArabic ? "right" : "left"}; vertical-align: top; }
  th { font-size: 10px; }
  .qty, .amount { white-space: nowrap; text-align: ${isArabic ? "left" : "right"}; }
  .note { display: block; color: #444; font-size: 10px; white-space: pre-wrap; }
  .totals { border-top: 1px dashed #333; margin-top: 10px; padding-top: 8px; }
  .totals div { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; }
  .grand { border-top: 1px solid #111; margin-top: 5px; padding-top: 8px !important; font-size: 16px; }
  .order-notes { border: 1px dashed #777; padding: 7px; margin-top: 10px; white-space: pre-wrap; }
  .prep td { font-size: 15px; padding: 8px 2px; }
  .prep td strong { font-size: 17px; }
  .notes-block { border: 2px solid #111; padding: 7px; margin-top: 10px; }
  .notes-block h3 { margin: 0 0 5px; font-size: 14px; text-align: center; letter-spacing: 1px; }
  .notes-block p { font-size: 14px; margin: 4px 0; }
  .notes-block .rule { border-bottom: 1px solid #111; height: 20px; }
  footer { border-top: 1px dashed #333; margin-top: 12px; padding-top: 8px; text-align: center; font-size: 10px; }
  @media screen { body { margin: 12px auto; padding: 8px; box-shadow: 0 0 12px #999; } }
</style>
</head>
<body>
<header>
  <h1>${escapePrintHtml(cafeName)}</h1>
  <h2>${tr(isReceipt ? "فاتورة مبيعات" : "تذكرة تحضير للباريستا", isReceipt ? "Sales receipt" : "Barista preparation ticket")}</h2>
  <p>${tr("رقم الطلب", "Order number")}: #${escapePrintHtml(order.orderNumber)}</p>
</header>
<div class="meta"><span>${tr("نوع الطلب", "Order type")}</span><b>${escapePrintHtml(orderType)}</b></div>
${order.tableLabel ? `<div class="meta"><span>${tr("ترابيزة", "Table")}</span><b>${escapePrintHtml(order.tableLabel)}</b></div>` : ""}
<div class="meta"><span>${tr("التاريخ", "Date")}</span><b>${escapePrintHtml(createdAt)}</b></div>
<table class="${isReceipt ? "" : "prep"}">
  <thead><tr><th>${tr("الصنف", "Item")}</th><th class="qty">${tr("الكمية", "Qty")}</th>${isReceipt ? `<th class="amount">${tr("الإجمالي", "Total")}</th>` : ""}</tr></thead>
  <tbody>${items}</tbody>
</table>
${isReceipt && order.notes ? `<div class="order-notes"><b>${tr("ملاحظات الطلب:", "Order notes:")}</b><br>${escapePrintHtml(order.notes)}</div>` : ""}
${isReceipt ? "" : notesSection}
${totals}
<footer>${tr(isReceipt ? "شكرًا لزيارتكم" : "يرجى مراجعة الأصناف والملاحظات قبل التجهيز", isReceipt ? "Thank you for visiting" : "Check items and notes before preparation")}</footer>
<script>window.addEventListener("load", () => { document.documentElement.dataset.ready = "true"; });</script>
</body>
</html>`;
}

/**
 * Print a document built by buildCafePrintHtml without opening a popup.
 * A print frame is used because window.open() from a non-user event (such as
 * an order arriving while the station is idle) is blocked by the browser.
 *
 * The frame is parked off-screen with a real size instead of being hidden or
 * collapsed: Chrome can print a blank page for a display:none or 0x0 frame, and
 * it must stay in the document until the print job has been handed off, so it
 * is only removed on afterprint (or a minute later if the browser never fires
 * it). data-print-* attributes record what happened, for support.
 */
export function printCafeHtml(html: string, orderId?: string): HTMLIFrameElement | null {
  const frame = document.createElement("iframe");
  frame.id = "cafeos-print-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("title", "CAFE OS print frame");
  if (orderId) frame.setAttribute("data-print-order", orderId);
  frame.style.cssText =
    "position:fixed;left:-10000px;top:0;width:380px;height:600px;border:0;background:#fff;pointer-events:none";
  document.body.appendChild(frame);
  const frameWindow = frame.contentWindow;
  const frameDocument = frameWindow?.document;
  if (!frameWindow || !frameDocument) {
    frame.remove();
    return null;
  }
  let removed = false;
  const removeFrame = () => {
    if (removed) return;
    removed = true;
    frame.remove();
  };
  frameDocument.open();
  frameDocument.write(html);
  frameDocument.close();
  const run = () => {
    // Keep the frame for a few seconds after the browser reports the job done:
    // the print dialog is a separate window, and a frame that vanishes the moment
    // print() returns is impossible to inspect when a station stops printing.
    frameWindow.addEventListener("afterprint", () => window.setTimeout(removeFrame, 5000), { once: true });
    try {
      frameWindow.focus();
      frameWindow.print();
      frame.setAttribute("data-print-called", "1");
    } catch (error) {
      frame.setAttribute("data-print-error", error instanceof Error ? error.message : String(error));
      removeFrame();
    } finally {
      window.setTimeout(removeFrame, 60000);
      // Hand the keyboard back to the page the staff member is working in.
      window.setTimeout(() => { try { window.focus(); } catch { /* ignore */ } }, 0);
    }
  };
  if (frameDocument.readyState === "complete") window.setTimeout(run, 150);
  else frame.addEventListener("load", () => window.setTimeout(run, 150), { once: true });
  return frame;
}
