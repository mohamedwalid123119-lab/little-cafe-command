import QRCode from "qrcode";

export type CafePrintKind = "receipt" | "customer_bill" | "barista_ticket" | "shisha_ticket";

export type CafePrintOrder = {
  orderNumber: number | string;
  orderType: string;
  tableLabel: string | null;
  createdAt: string;
  notes: string | null;
  subtotal: number;
  discount: number;
  /**
   * The percentage the discount was taken as, when the cashier took it as a
   * percentage. Empty on a bill with no discount or with a fixed one.
   */
  discountPercent?: number | null;
  tax: number;
  /** The service charge the bill carries; bills from before it existed leave it out. */
  service?: number;
  total: number;
  /** What came back to the guest on this bill; printed only when it is above zero. */
  refundedAmount?: number;
  paymentMethod: string | null;
  /** The bill's parts when it was paid by more than one method. */
  paymentParts?: Array<{ method: string; amount: number }>;
  /** Who rang it up; empty prints no cashier cell at all. */
  cashierName?: string | null;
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

/** A discount percentage as the paper shows it: 10, or 12.5 when it has a fraction. */
function formatPercent(value: number): string {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return "0";
  return Number.isInteger(percent) ? String(percent) : String(Math.round(percent * 100) / 100);
}

/** How every method is named on paper, in both languages. */
const PAYMENT_METHOD_NAMES: Record<string, [string, string]> = {
  cash: ["كاش", "Cash"],
  instapay: ["إنستا باي", "InstaPay"],
  card: ["بطاقة", "Card"],
  wallet: ["محفظة", "Wallet"],
  bank_transfer: ["تحويل بنكي", "Bank transfer"],
  other: ["أخرى", "Other"],
  split: ["مقسومة", "Split"],
};

function paymentMethodName(method: string, tr: (ar: string, en: string) => string): string {
  const pair = PAYMENT_METHOD_NAMES[method];
  return pair ? tr(pair[0], pair[1]) : method;
}

/**
 * What the owner can change about a printed ticket. Every field is optional and
 * omitting it reproduces the ticket the app printed before settings existed.
 */
export type CafePrintSettings = {
  show_notes?: boolean;
  show_prices?: boolean;
  font_size?: "small" | "medium" | "large";
  /** Empty keeps the cafe name the app already supplies. */
  header_name?: string | null;
  header_branch?: string | null;
  header_phone?: string | null;
  header_address?: string | null;
  /** Undefined keeps the built-in footer; an empty string removes it. */
  footer_text?: string | null;
  /** Inline logo image (data URL). Empty prints no logo and no frame. */
  logo_data_url?: string | null;
  /** URL encoded in the receipt QR block. Empty prints no QR block. */
  qr_target_url?: string | null;
  /** Instagram handle under the name. Empty prints no line. */
  instagram_handle?: string | null;
};

export function buildCafePrintHtml({
  kind,
  cafeName,
  currency,
  language,
  order,
  settings,
}: {
  kind: CafePrintKind;
  cafeName: string;
  currency: string;
  order: CafePrintOrder;
  language?: "ar" | "en";
  settings?: CafePrintSettings | null;
}): string {
  const isReceipt = kind === "receipt";
  const isCustomerBill = kind === "customer_bill";
  const isShishaTicket = kind === "shisha_ticket";
  const isArabic = language !== "en";
  const tr = (ar: string, en: string) => isArabic ? ar : en;
  const showNotes = settings?.show_notes !== false;
  // A receipt always shows money; a prep ticket only when the owner asks for it.
  const showPrices = isReceipt || isCustomerBill || settings?.show_prices === true;
  const scale = settings?.font_size === "small" ? 0.9 : settings?.font_size === "large" ? 1.18 : 1;
  const px = (base: number) => `${Math.round(base * scale * 10) / 10}px`;
  const headerName = (settings?.header_name ?? "").trim() || cafeName;
  const headerLines = [settings?.header_branch, settings?.header_phone, settings?.header_address]
    .map((value) => (value ?? "").trim())
    .filter(Boolean);
  const footerText = isReceipt
    ? tr("شكرًا لزيارتكم", "Thank you for visiting")
    : isCustomerBill
      ? settings?.footer_text === undefined || settings?.footer_text === null
        ? "فاتورة للعرض — بعد التحصيل تتطبع فاتورة المبيعات"
        : String(settings.footer_text)
    : settings?.footer_text === undefined || settings?.footer_text === null
      ? tr("يرجى مراجعة الأصناف والملاحظات قبل التجهيز", "Check items and notes before preparation")
      : String(settings.footer_text).trim();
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
  const items = order.items.map((item) => `
    <tr>
      <td>
        <strong>${escapePrintHtml(item.name)}</strong>
        ${showNotes && item.notes ? `<small class="note">${escapePrintHtml(item.notes)}</small>` : ""}
      </td>
      <td class="qty">${escapePrintHtml(item.quantity)}</td>
      ${showPrices ? `<td class="amount">${money(item.lineTotal, currency)}</td>` : ""}
    </tr>`).join("");
  const paymentName = (method: string) => paymentMethodName(method, tr);
  const paymentLabel = order.paymentMethod ? paymentName(order.paymentMethod) : tr("غير محدد", "Unspecified");
  // A bill paid by more than one method carries every part, so the document that
  // prints can show where the money went instead of only that it was split.
  const paymentParts = (order.paymentParts ?? [])
    .filter((part) => Number(part.amount) > 0)
    .map((part) => ({ method: part.method, amount: Number(part.amount) }));
  if (isReceipt || isCustomerBill) {
    return moneyDocumentHtml({
      isArabic,
      px,
      heading: isReceipt
        ? tr("فاتورة مبيعات", "Sales receipt")
        : tr("فاتورة مؤقتة", "Temporary bill"),
      documentTitle: isReceipt ? tr("فاتورة", "Receipt") : tr("فاتورة مؤقتة", "Temporary bill"),
      headerName,
      branchLine: (settings?.header_branch ?? "").trim(),
      phoneLine: (settings?.header_phone ?? "").trim(),
      addressLine: (settings?.header_address ?? "").trim(),
      instagram: normaliseInstagram(settings?.instagram_handle),
      logo: (settings?.logo_data_url ?? "").trim(),
      qrTarget: (settings?.qr_target_url ?? "").trim(),
      cashierName: (order.cashierName ?? "").trim(),
      order,
      orderType,
      currency,
      paymentParts: isCustomerBill ? [] : paymentParts,
      paymentLine: isCustomerBill
        ? tr("غير مدفوعة — التحصيل في الكاشير", "Unpaid — collect at the cashier")
        : `${tr("مدفوعة", "Paid")} — ${escapePrintHtml(paymentLabel)}`,
      thankSub: (settings?.footer_text ?? "").trim() || tr("نراكم المرة القادمة", "See you next time"),
      tr,
    });
  }

  const metaLine = headerLines
    .map((line) => escapePrintHtml(line))
    .join(`<span class="dot"> · </span>`);
  return prepDocumentHtml({
    isArabic,
    px,
    heading: tr(
      isShishaTicket ? "تذكرة تحضير الشيشة" : "تذكرة تحضير للباريستا",
      isShishaTicket ? "Shisha preparation ticket" : "Barista preparation ticket",
    ),
    documentTitle: tr(
      isShishaTicket ? "تذكرة شيشة" : "تذكرة تحضير",
      isShishaTicket ? "Shisha ticket" : "Preparation ticket",
    ),
    headerName,
    metaLine,
    logo: (settings?.logo_data_url ?? "").trim(),
    order,
    orderType,
    currency,
    showPrices: showPrices === true,
    showNotes: showNotes !== false,
    footerText,
    tr,
  });
}


/**
 * The preparation ticket: the same boxed family as the customer document, but
 * built to be read across a counter. One line per item, its comment underneath,
 * and a quantity column big enough to read at a glance.
 */
function prepDocumentHtml(params: {
  isArabic: boolean;
  px: (base: number) => string;
  heading: string;
  documentTitle: string;
  headerName: string;
  metaLine: string;
  logo: string;
  order: CafePrintOrder;
  orderType: string;
  currency: string;
  showPrices: boolean;
  showNotes: boolean;
  footerText: string;
  tr: (ar: string, en: string) => string;
}): string {
  const { isArabic, px, order, tr } = params;
  const amount = (value: number) => Number(value || 0).toFixed(2);
  const pad2 = (value: number) => String(value).padStart(2, "0");
  const created = new Date(order.createdAt);
  const valid = !Number.isNaN(created.getTime());
  const dateText = valid
    ? `${pad2(created.getDate())}/${pad2(created.getMonth() + 1)}/${created.getFullYear()}`
    : "";
  const hour24 = created.getHours();
  const timeText = valid
    ? `${hour24 % 12 === 0 ? 12 : hour24 % 12}:${pad2(created.getMinutes())} ${hour24 < 12 ? tr("ص", "AM") : tr("م", "PM")}`
    : "";

  const rows = order.items
    .map((item) => {
      const comment = params.showNotes && item.notes ? item.notes.trim() : "";
      return `
    <tr>
      <td class="iname"><b>${escapePrintHtml(item.name)}</b>${comment ? `<span class="note">${escapePrintHtml(comment)}</span>` : ""}</td>
      <td class="qty">${escapePrintHtml(item.quantity)}</td>${params.showPrices ? `<td class="num">${amount(item.lineTotal)}</td>` : ""}
    </tr>`;
    })
    .join("");

  const infoCells = [`<div class="c"><span>${tr("النوع", "Type")}</span><b>${escapePrintHtml(params.orderType)}</b></div>`];
  if (order.tableLabel) {
    infoCells.push(`<div class="c"><span>${tr("طاولة", "Table")}</span><b>${escapePrintHtml(order.tableLabel)}</b></div>`);
  }
  // The date gets its own row: three cells of Arabic labels plus a full date and
  // time do not fit across 74mm without squeezing something unreadable.
  const dateRow = `<div class="info"><div class="c"><span>${tr("التاريخ والوقت", "Date and time")}</span><b dir="ltr">${escapePrintHtml(`${dateText} · ${timeText}`)}</b></div></div>`;

  const notes = params.showNotes && order.notes && order.notes.trim()
    ? `<div class="notes"><b>${tr("ملاحظات الطلب:", "Order notes:")}</b> ${escapePrintHtml(order.notes)}</div>`
    : "";

  return `<!doctype html>
<html lang="${isArabic ? "ar" : "en"}" dir="${isArabic ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapePrintHtml(params.documentTitle)} #${escapePrintHtml(order.orderNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { width: 74mm; margin: 0 auto; color: #111; background: #fff; font: ${px(10)}/1.22 Arial, "Segoe UI", sans-serif; }
  .doc { border: 0.4mm solid #111; }
  .topbar { height: 1.2mm; background: #111; }
  .hero { display: flex; align-items: center; justify-content: center; gap: 2mm; padding: 2.2mm 1.6mm 0.8mm; }
  .hero .name { font-size: ${px(18)}; font-weight: 800; line-height: 1.1; text-align: center; }
  .hero .logo { width: 10mm; height: 10mm; object-fit: contain; border: 0.35mm solid #111; background: #fff; padding: 0.4mm; flex: 0 0 auto; }
  .meta { text-align: center; font-size: ${px(8)}; padding: 0.4mm 1.6mm 1.8mm; border-bottom: 0.7mm solid #111; }
  .meta .dot { color: #666; }
  .banner { display: flex; align-items: stretch; border-bottom: 0.35mm solid #111; }
  .banner .title { flex: 1 1 auto; text-align: center; font-size: ${px(11)}; font-weight: 800; padding: 1.3mm 1.4mm; }
  .banner .num { flex: 0 0 24mm; display: flex; align-items: baseline; justify-content: space-between; gap: 1mm; padding: 1.3mm 1.4mm; border-inline-start: 0.35mm solid #111; font-size: ${px(9)}; }
  .banner .num b { font-size: ${px(11)}; }
  .info { display: flex; border-bottom: 0.35mm solid #111; }
  .info .c { flex: 1 1 0; min-width: 0; display: flex; align-items: baseline; justify-content: space-between; gap: 1.2mm; padding: 1.1mm 1.4mm; border-inline-start: 0.35mm solid #111; }
  .info .c:first-child { border-inline-start: 0; }
  .info .c span { font-size: ${px(8)}; color: #333; white-space: nowrap; }
  .info .c b { font-size: ${px(10)}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  table.items { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.items th, table.items td { border-inline-start: 0.35mm solid #111; padding: 0.4mm 1.2mm; vertical-align: middle; }
  table.items th:first-child, table.items td:first-child { border-inline-start: 0; }
  table.items th { font-size: ${px(8)}; font-weight: 700; height: 4.6mm; text-align: center; border-bottom: 0.55mm solid #111; }
  table.items th.iname, table.items td.iname { text-align: start; }
  table.items tr { height: 4.6mm; }
  table.items tr + tr td { border-top: 0.55mm solid #111; }
  table.items td.iname { overflow: hidden; }
  table.items td.iname b { font-size: ${px(13)}; font-weight: 800; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  table.items td.iname .note { display: block; font-size: ${px(8)}; color: #444; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  table.items td.qty { width: 20%; text-align: center; font-size: ${px(15)}; font-weight: 800; white-space: nowrap; }
  table.items td.num { width: 20%; text-align: center; font-size: ${px(10)}; white-space: nowrap; }
  .notes { border-top: 0.35mm solid #111; padding: 1.1mm 1.4mm; font-size: ${px(9)}; }
  .footer { border-top: 0.35mm solid #111; margin-top: 1mm; text-align: center; font-size: ${px(10)}; font-weight: 700; padding: 1.5mm 1.4mm; }
  @media screen { body { margin: 10px auto; padding: 4px; box-shadow: 0 0 10px #999; } }
</style>
</head>
<body>
<div class="doc">
  <div class="topbar"></div>
  <div class="hero">
    ${params.logo ? `<img class="logo" src="${escapePrintHtml(params.logo)}" alt="">` : ""}
    <div class="name">${escapePrintHtml(params.headerName)}</div>
  </div>
  ${params.metaLine ? `<div class="meta">${params.metaLine}</div>` : `<div class="meta" style="border-bottom:0.7mm solid #111">&nbsp;</div>`}
  <div class="banner">
    <div class="title">${escapePrintHtml(params.heading)}</div>
    <div class="num"><span>${tr("رقم الطلب", "Order")}</span><b>#${escapePrintHtml(order.orderNumber)}</b></div>
  </div>
  <div class="info">${infoCells.join("")}</div>
  ${dateRow}
  <table class="items">
    <colgroup><col style="width:${params.showPrices ? 60 : 80}%"><col style="width:20%">${params.showPrices ? `<col style="width:20%">` : ""}</colgroup>
    <thead><tr><th class="iname">${tr("الصنف", "Item")}</th><th>${tr("الكمية", "Qty")}</th>${params.showPrices ? `<th>${tr("السعر", "Price")}</th>` : ""}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
  ${notes}
  ${params.footerText ? `<div class="footer">${escapePrintHtml(params.footerText)}</div>` : ""}
</div>
</body>
</html>`;
}

export function buildTableCustomerBillHtml({ cafeName, currency, language, settings, tableLabel, tickets }: {
  cafeName: string; currency: string; language?: "ar" | "en"; settings?: CafePrintSettings | null;
  tableLabel: string; tickets: CafePrintOrder[];
}): string {
  const ar = language !== "en";
  const tr = (a: string, e: string) => ar ? a : e;
  const name = (settings?.header_name ?? "").trim() || cafeName;
  const header = [settings?.header_branch, settings?.header_phone, settings?.header_address].map(v => (v ?? "").trim()).filter(Boolean);
  const rows = tickets.flatMap(t => t.items.map(i => ({ name: i.name, quantity: i.quantity, total: i.lineTotal })));
  const total = tickets.reduce((sum, t) => sum + Number(t.total || 0), 0);
  const nums = tickets.map(t => `#${t.orderNumber}`).join("، ");
  const footer = settings?.footer_text == null ? "فاتورة للعرض — بعد التحصيل تتطبع فاتورة المبيعات" : String(settings.footer_text);
  return `<!doctype html><html lang="${ar ? "ar" : "en"}" dir="${ar ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فاتورة مؤقتة</title>
<style>@page{size:80mm auto;margin:3mm}*{box-sizing:border-box}body{width:74mm;margin:0 auto;color:#111;background:#fff;font:12px/1.55 Arial,sans-serif}header{text-align:center;border-bottom:1px dashed #333;padding-bottom:10px;margin-bottom:10px}h1{font-size:19px;margin:0 0 4px}h2{font-size:15px;margin:8px 0}.header-line{margin:1px 0;font-size:11px}table{width:100%;border-collapse:collapse;margin-top:8px}th,td{padding:6px 2px;border-bottom:1px dashed #bbb;text-align:${ar ? "right" : "left"}}.qty,.amount{text-align:${ar ? "left" : "right"};white-space:nowrap}.totals{border-top:1px dashed #333;margin-top:10px;padding-top:8px}.grand{display:flex;justify-content:space-between;border-top:1px solid #111;padding-top:8px;font-size:16px}.small{font-size:10px;margin-top:8px}footer{border-top:1px dashed #333;margin-top:12px;padding-top:8px;text-align:center;font-size:10px;white-space:pre-wrap}@media screen{body{margin:12px auto;padding:8px;box-shadow:0 0 12px #999}}</style></head><body>
<header><h1>${escapePrintHtml(name)}</h1>${header.map(v=>`<p class="header-line">${escapePrintHtml(v)}</p>`).join("")}<h2>${tr("فاتورة مؤقتة","Temporary bill")}</h2><p>${tr("طاولة","Table")} ${escapePrintHtml(tableLabel)}</p></header>
<table><thead><tr><th>${tr("الصنف","Item")}</th><th class="qty">${tr("الكمية","Qty")}</th><th class="amount">${tr("الإجمالي","Total")}</th></tr></thead><tbody>${rows.map(i=>`<tr><td>${escapePrintHtml(i.name)}</td><td class="qty">${escapePrintHtml(i.quantity)}</td><td class="amount">${money(i.total,currency)}</td></tr>`).join("")}</tbody></table>
<section class="totals"><div class="grand"><span>${tr("إجمالي الطاولة","Table total")}</span><b>${money(total,currency)}</b></div></section><p class="small">${tr("فواتير:","Tickets:")} ${escapePrintHtml(nums)}</p>${footer ? `<footer>${escapePrintHtml(footer)}</footer>` : ""}</body></html>`;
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

/** `@name` from anything the owner typed: a handle, an @handle or a profile URL. */
export function normaliseInstagram(raw?: string | null): string {
  const value = (raw ?? "").trim();
  if (!value) return "";
  const fromUrl = value.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  const typed = (fromUrl?.[1] ?? value).replace(/^@+/, "").replace(/\/+$/, "");
  return typed ? `@${typed}` : "";
}

/**
 * A QR code as inline SVG. Returns an empty string when the target cannot be
 * encoded, so a bad URL never prints a broken image or an empty frame.
 */
export function qrSvgFor(text: string): string {
  const target = (text ?? "").trim();
  if (!target) return "";
  try {
    const qr = QRCode.create(target, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    const cells: string[] = [];
    for (let row = 0; row < size; row += 1) {
      for (let column = 0; column < size; column += 1) {
        if (qr.modules.get(row, column)) cells.push(`M${column} ${row}h1v1h-1z`);
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR"><rect width="${size}" height="${size}" fill="#fff"/><path d="${cells.join("")}" fill="#111"/></svg>`;
  } catch {
    return "";
  }
}

/**
 * The money document: the customer-facing receipt and the temporary bill.
 * One line per item, a boxed grid and a heavy net frame, as approved.
 * Every identity element (logo, phone, Instagram, QR, address) prints only when
 * the owner filled it, so an empty setting leaves no frame, no placeholder and
 * no invented contact detail on the paper.
 */
function moneyDocumentHtml(params: {
  isArabic: boolean;
  px: (base: number) => string;
  heading: string;
  documentTitle: string;
  headerName: string;
  branchLine: string;
  phoneLine: string;
  addressLine: string;
  instagram: string;
  logo: string;
  qrTarget: string;
  cashierName: string;
  order: CafePrintOrder;
  orderType: string;
  currency: string;
  /** Every method the bill was paid by, when it was paid by more than one. */
  paymentParts: Array<{ method: string; amount: number }>;
  paymentLine: string;
  thankSub: string;
  tr: (ar: string, en: string) => string;
}): string {
  const { isArabic, px, order, tr } = params;
  const amount = (value: number) => Number(value || 0).toFixed(2);
  const currencyLabel = isArabic
    ? params.currency === "EGP" ? "ج.م" : params.currency
    : params.currency;
  const pad2 = (value: number) => String(value).padStart(2, "0");
  const created = new Date(order.createdAt);
  const dateText = Number.isNaN(created.getTime())
    ? ""
    : `${pad2(created.getDate())}/${pad2(created.getMonth() + 1)}/${created.getFullYear()}`;
  const hour24 = created.getHours();
  const timeText = Number.isNaN(created.getTime())
    ? ""
    : `${pad2(hour24 % 12 === 0 ? 12 : hour24 % 12)}:${pad2(created.getMinutes())} ${hour24 < 12 ? tr("ص", "AM") : tr("م", "PM")}`;
  // The bill's service charge reaches the paper as it was saved. A bill from before
  // the charge existed still prints it as the part of the net the rows do not
  // explain, so an old receipt reprints exactly as it was paid.
  const service = order.service != null && Number.isFinite(Number(order.service))
    ? Number(order.service)
    : Math.max(
      0,
      Math.round(
        (Number(order.total || 0) -
          (Number(order.subtotal || 0) - Number(order.discount || 0) + Number(order.tax || 0))) * 100,
      ) / 100,
    );

  // A percentage bill says so on the paper, so the guest and the cashier read the
  // same reason for the number. A fixed discount prints exactly as before.
  const percentValue = order.discountPercent != null && Number(order.discountPercent) > 0
    ? Number(order.discountPercent)
    : null;
  const discountLabel = percentValue != null
    ? tr(`خصم ${formatPercent(percentValue)}%`, `Discount ${formatPercent(percentValue)}%`)
    : tr("خصم", "Discount");

  const infoCells = [
    `<div class="c"><span>${tr("طلب", "Order")}</span><b>${escapePrintHtml(order.orderNumber)}</b></div>`,
  ];
  if (order.tableLabel) {
    infoCells.push(`<div class="c"><span>${tr("طاولة", "Table")}</span><b>${escapePrintHtml(order.tableLabel)}</b></div>`);
  }
  if (params.cashierName) {
    infoCells.push(`<div class="c"><span>${tr("كاشير", "Cashier")}</span><b>${escapePrintHtml(params.cashierName)}</b></div>`);
  }

  const itemRows = order.items
    .map(
      (item) => `
    <tr>
      <td class="iname">${escapePrintHtml(item.name)}</td>
      <td class="num">${escapePrintHtml(item.quantity)}</td>
      <td class="num">${amount(item.unitPrice)}</td>
      <td class="num">${amount(item.lineTotal)}</td>
    </tr>`,
    )
    .join("");

  // The breakdown the customer needs when the bill was paid in more than one
  // method: each method with its own amount, in the paper's own number format.
  // A one-method bill prints no row at all, exactly as before.
  const paymentPartsLine = params.paymentParts.length > 1
    ? params.paymentParts
      .map((part) => `${paymentMethodName(part.method, tr)} ${amount(part.amount)}`)
      .join(" + ")
    : "";
  const paymentPartsRow = paymentPartsLine
    ? `<div class="netparts"><span>${tr("التوزيع", "Breakdown")}</span><b>${escapePrintHtml(paymentPartsLine)}</b></div>`
    : "";

  // A guest who got money back needs the paper to say so: the refund and the net
  // after it, right under the net. A bill with no refund prints exactly as before.
  const refundedTotal = Number(order.refundedAmount ?? 0);
  const refundRows = refundedTotal > 0
    ? `
    <div class="netrow"><span>${tr("مرتجع", "Refund")}</span><b dir="ltr">-${amount(refundedTotal)}</b></div>
    <div class="netrow"><span>${tr("الصافي بعد المرتجع", "Net after refund")}</span><b>${amount(Math.max(0, Number(order.total || 0) - refundedTotal))} <small>${escapePrintHtml(currencyLabel)}</small></b></div>`
    : "";

  const qr = qrSvgFor(params.qrTarget);
  const qrCell = qr
    ? `<div class="qrcell">${qr}<span>${tr("امسح القائمة", "Scan the menu")}</span></div>`
    : "";

  const contactBits: string[] = [];
  if (params.phoneLine) {
    contactBits.push(
      `${tr("واتساب", "WhatsApp")} <span dir="ltr">${escapePrintHtml(params.phoneLine)}</span>`,
    );
  }
  if (params.instagram) {
    contactBits.push(
      `${tr("إنستجرام", "Instagram")} <span dir="ltr">${escapePrintHtml(params.instagram)}</span>`,
    );
  }
  const contactLine = contactBits.join(`<span class="dot"> · </span>`);
  const addressLine = [params.branchLine, params.addressLine]
    .filter(Boolean)
    .map((line) => escapePrintHtml(line))
    .join(" — ");
  const contactRows = [contactLine, addressLine]
    .filter(Boolean)
    .map((line) => `<div>${line}</div>`)
    .join("");
  const notesRow =
    order.notes && order.notes.trim()
      ? `<div class="notes"><b>${tr("ملاحظات", "Notes")}:</b> ${escapePrintHtml(order.notes)}</div>`
      : "";

  return `<!doctype html>
<html lang="${isArabic ? "ar" : "en"}" dir="${isArabic ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapePrintHtml(params.documentTitle)} #${escapePrintHtml(order.orderNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { width: 74mm; margin: 0 auto; color: #111; background: #fff; font: ${px(10)}/1.22 Arial, "Segoe UI", sans-serif; }
  .doc { border: 0.4mm solid #111; }
  .topbar { height: 1.2mm; background: #111; }
  .hero { display: flex; align-items: center; justify-content: center; gap: 2mm; padding: 1.5mm 1.6mm; border-bottom: 0.7mm solid #111; }
  .hero .name { font-size: ${px(18)}; font-weight: 800; line-height: 1.1; text-align: center; }
  .hero .logo { width: 10mm; height: 10mm; object-fit: contain; border: 0.35mm solid #111; background: #fff; padding: 0.4mm; flex: 0 0 auto; }
  .banner { text-align: center; font-size: ${px(11)}; font-weight: 800; padding: 0.8mm 1.6mm; border-bottom: 0.35mm solid #111; }
  .info { display: flex; border-bottom: 0.35mm solid #111; }
  .info .c { flex: 1 1 0; min-width: 0; display: flex; align-items: baseline; justify-content: space-between; gap: 1.2mm; padding: 0.85mm 1.4mm; border-inline-start: 0.35mm solid #111; }
  .info .c:first-child { border-inline-start: 0; }
  .info .c span { font-size: ${px(8)}; color: #333; white-space: nowrap; }
  .info .c b { font-size: ${px(10)}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .info .c.wide { flex: 1.7 1 0; }
  table.items { width: 100%; border-collapse: collapse; table-layout: fixed; border-bottom: 0.35mm solid #111; }
  table.items th, table.items td { border-inline-start: 0.35mm solid #111; padding: 0 1.2mm; vertical-align: middle; }
  table.items th:first-child, table.items td:first-child { border-inline-start: 0; }
  table.items th { font-size: ${px(8)}; font-weight: 700; height: 4.6mm; text-align: center; border-bottom: 0.55mm solid #111; }
  table.items tr { height: 4.6mm; }
  table.items tbody tr + tr td { border-top: 0.55mm solid #111; }
  table.items td { font-size: ${px(10)}; }
  table.items td.num { text-align: center; white-space: nowrap; }
  table.items th.iname, table.items td.iname { text-align: start; }
  table.items td.iname { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .totals { display: flex; flex-wrap: wrap; border: 0.35mm solid #111; margin-top: 0.9mm; }
  .totals .t { flex: 1 1 50%; display: flex; align-items: baseline; justify-content: space-between; gap: 1.2mm; padding: 0.8mm 1.4mm; border-inline-start: 0.35mm solid #111; border-bottom: 0.35mm solid #111; }
  .totals .t:nth-child(2n+1) { border-inline-start: 0; }
  .totals .t:nth-child(n+3) { border-bottom: 0; }
  .totals .t span { font-size: ${px(9)}; color: #333; white-space: nowrap; }
  .totals .t b { font-size: ${px(10)}; white-space: nowrap; }
  .net { border: 0.8mm solid #111; margin-top: 1mm; }
  .netrow { display: flex; align-items: baseline; justify-content: space-between; gap: 2mm; padding: 1mm 1.6mm; border-bottom: 0.35mm solid #111; }
  .netrow span { font-size: ${px(11)}; font-weight: 800; }
  .netrow b { font-size: ${px(19)}; font-weight: 800; line-height: 1; white-space: nowrap; }
  .netrow b small { font-size: ${px(9)}; font-weight: 700; }
  .netpay { text-align: center; font-size: ${px(10)}; font-weight: 700; padding: 1mm 1.6mm; }
  .netparts { display: flex; align-items: baseline; justify-content: space-between; gap: 2mm; padding: 1mm 1.6mm; border-top: 0.35mm solid #111; }
  .netparts span { font-size: ${px(10)}; font-weight: 700; }
  .netparts b { font-size: ${px(10)}; font-weight: 800; }
  .thanks { display: flex; align-items: stretch; border: 0.35mm solid #111; margin-top: 1mm; }
  .thanks .qrcell { flex: 0 0 21mm; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6mm; padding: 1mm 0.8mm; border-inline-start: 0.35mm solid #111; }
  .thanks .qrcell svg { width: 13mm; height: 13mm; }
  .thanks .qrcell span { font-size: ${px(7)}; }
  .thanks .txt { flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6mm; padding: 1.2mm; text-align: center; }
  .thanks .txt b { font-size: ${px(11)}; }
  .thanks .txt span { font-size: ${px(8)}; }
  .notes { border: 0.35mm solid #111; border-top: 0; padding: 0.8mm 1.4mm; font-size: ${px(8)}; }
  .contacts { border: 0.35mm solid #111; margin-top: 0.9mm; text-align: center; font-size: ${px(8)}; }
  .contacts > div { padding: 0.8mm 1.4mm; }
  .contacts > div + div { border-top: 0.35mm solid #111; }
  .dot { color: #666; }
  .brand { text-align: right; font-size: ${px(7)}; color: #666; letter-spacing: 0.4px; margin-top: 0.8mm; }
  @media screen { body { margin: 10px auto; padding: 4px; box-shadow: 0 0 10px #999; } }
</style>
</head>
<body>
<div class="doc">
  <div class="topbar"></div>
  <div class="hero">
    ${params.logo ? `<img class="logo" src="${escapePrintHtml(params.logo)}" alt="">` : ""}
    <div class="name">${escapePrintHtml(params.headerName)}</div>
  </div>
  <div class="banner">${escapePrintHtml(params.heading)}</div>
  <div class="info">${infoCells.join("")}</div>
  <div class="info">
    <div class="c wide"><span>${tr("التاريخ والوقت", "Date and time")}</span><b dir="ltr">${escapePrintHtml(`${dateText} · ${timeText}`)}</b></div>
    <div class="c"><span>${tr("نوع", "Type")}</span><b>${escapePrintHtml(params.orderType)}</b></div>
  </div>
  <table class="items">
    <colgroup><col style="width:44%"><col style="width:16%"><col style="width:20%"><col style="width:20%"></colgroup>
    <thead><tr><th class="iname">${tr("الصنف", "Item")}</th><th>${tr("الكمية", "Qty")}</th><th>${tr("السعر", "Price")}</th><th>${tr("الإجمالي", "Total")}</th></tr></thead>
    <tbody>${itemRows}</tbody>
  </table>
  <div class="totals">
    <div class="t"><span>${tr("الإجمالي", "Subtotal")}</span><b>${amount(order.subtotal)}</b></div>
    <div class="t"><span>${tr("خدمة", "Service")}</span><b>${amount(service)}</b></div>
    <div class="t"><span>${tr("الضريبة", "Tax")}</span><b>${amount(order.tax)}</b></div>
    <div class="t"><span>${discountLabel}</span><b>${amount(order.discount)}</b></div>
  </div>
  <div class="net">
    <div class="netrow"><span>${tr("الصافي", "Net")}</span><b>${amount(order.total)} <small>${escapePrintHtml(currencyLabel)}</small></b></div>${refundRows}
    <div class="netpay">${params.paymentLine}</div>
    ${paymentPartsRow}
  </div>
  <div class="thanks">
    <div class="txt"><b>${tr("شكرًا لزيارتكم", "Thank you for visiting")}</b><span>${escapePrintHtml(params.thankSub)}</span></div>
    ${qrCell}
  </div>
  ${notesRow}
  ${contactRows ? `<div class="contacts">${contactRows}</div>` : ""}
</div>
<div class="brand">CAFE OS</div>
</body>
</html>`;
}

/** Everything the printed shift report shows, already added up by the database. */
export type ShiftReportInput = {
  cafeName: string;
  branchName?: string;
  currency: string;
  language?: "ar" | "en";
  settings?: CafePrintSettings | null;
  openedAt: string;
  closedAt: string;
  ordersCount: number;
  sales: number;
  discount: number;
  /**
   * The same discounts split by how the cashier took them: bills with a fixed
   * amount, and bills with a percentage. Absent on a shift that took none, and
   * on an answer from a database that does not report the split yet.
   */
  discountAmountPart?: number;
  discountPercentPart?: number;
  discountPercentBills?: number;
  tax: number;
  /** Service charge collected in the shift, when the cafe charges one. */
  service?: number;
  methods: Array<{ method: string; total: number; orders_count?: number }>;
  openingBalance: number;
  expected: number;
  counted: number | null;
  variance: number | null;
  withdrawals: number;
  deposits: number;
  cashRefunded?: number;
  /** Cash expenses paid out of the drawer during the shift. */
  cashExpenses?: number;
  /** The same money line by line, so the sheet names each one instead of only totalling it. */
  drawerLines?: DrawerOutLine[];
  refundsTotal?: number;
  unpaidCount: number;
  unpaidTotal: number;
  splitCount?: number;
  splitTotal?: number;
  lateCount?: number;
  lateTotal?: number;
  printedAt?: string;
};

/** The 80mm sheet styles every shift report prints with, the same roll as the tickets. */
function shiftSheetCss(px: (base: number) => string): string {
  return `
  @page { size: 80mm auto; margin: 4mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    font-family: "Tajawal", "Cairo", "Segoe UI", Tahoma, sans-serif;
    color: #111;
    /* 80mm of paper leaves about 72mm the head can actually print. The sheet is
       64mm wide and centred in that, so no letter ever sits in the printer's
       non-printing edge, whatever the driver adds. */
    width: 64mm;
    margin: 0 auto;
    font-size: ${px(12)};
    overflow-wrap: anywhere;
  }
  .head { text-align: center; border-bottom: 1px dashed #111; padding-bottom: 6px; }
  .head h1 { margin: 0; font-size: ${px(16)}; line-height: 1.2; }
  .head p { margin: 2px 0 0; font-size: ${px(10)}; color: #333; }
  .title { text-align: center; margin: 8px 0 4px; font-size: ${px(13)}; font-weight: 800; }
  .window { text-align: center; font-size: ${px(10)}; color: #333; margin-bottom: 6px; }
  .big { text-align: center; border: 1px solid #111; border-radius: 6px; padding: 6px 4px; margin: 6px 0; }
  .big span { display: block; font-size: ${px(10)}; color: #444; }
  .big b { font-size: ${px(18)}; }
  .big.sub { padding: 4px; margin-top: -2px; }
  .big.sub b { font-size: ${px(14)}; }
  .grid { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 8px; }
  .grid div { flex: 1 1 calc(50% - 2px); min-width: 0; border: 1px solid #ccc; border-radius: 6px; padding: 3px; text-align: center; }
  .grid span { display: block; font-size: ${px(9)}; color: #555; }
  .grid b { font-size: ${px(11)}; }
  h2 { font-size: ${px(11)}; margin: 8px 0 2px; padding-bottom: 2px; border-bottom: 1px solid #111; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  td { padding: 3px 0; font-size: ${px(11)}; border-bottom: 1px dotted #ccc; vertical-align: top; overflow-wrap: anywhere; }
  td + td { padding-inline-start: 2mm; }
  td small { color: #666; font-size: ${px(9)}; }
  td.amount { width: 34%; text-align: left; font-weight: 700; white-space: nowrap; }
  html[dir="rtl"] td.amount { text-align: left; }
  tr:last-child td { border-bottom: 0; }
  .muted { color: #777; text-align: center; }
  ul { margin: 2px 0 0; padding-inline-start: 14px; }
  li { font-size: ${px(10)}; margin: 2px 0; }
  .foot { margin-top: 8px; border-top: 1px dashed #111; padding-top: 4px; text-align: center; font-size: ${px(9)}; color: #444; }
  .variance { font-weight: 800; }
`;
}

/** The extra rules the item-sales sheet needs, kept apart so the close sheet never changes. */
function shiftItemsExtraCss(px: (base: number) => string): string {
  return `
  table.items-table td small.line { display: block; color: #555; }
  table.totals td { font-weight: 800; border-top: 1px solid #111; border-bottom: 0; }
  table.totals td.muted { font-weight: 400; }
  .shift-foot-line { font-size: ${px(9)}; color: #444; }
`;
}

/** One sheet, on the roll or in a tab, from the same head, styles and footer. */
function shiftSheetDocument(params: { isArabic: boolean; title: string; css: string; body: string }): string {
  return `<!doctype html>
<html lang="${params.isArabic ? "ar" : "en"}" dir="${params.isArabic ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<title>${params.title}</title>
<style>${params.css}</style>
</head>
<body>${params.body}</body>
</html>`;
}

function shiftSheetScale(input: { settings?: CafePrintSettings | null }): (base: number) => string {
  const scale = input.settings?.font_size === "small" ? 0.92 : input.settings?.font_size === "large" ? 1.15 : 1;
  return (base: number) => `${Math.round(base * scale * 10) / 10}px`;
}

/** The cafe's own identity for the sheet: the same values the tickets print with. */
function shiftSheetIdentity(input: { cafeName: string; branchName?: string; settings?: CafePrintSettings | null }): {
  headerName: string;
  headerLines: string[];
} {
  const headerName = (input.settings?.header_name ?? "").trim() || input.cafeName;
  const headerLines = [input.branchName, input.settings?.header_branch, input.settings?.header_phone, input.settings?.header_address]
    .map((value) => (value ?? "").trim())
    .filter(Boolean)
    .filter((value, index, all) => all.indexOf(value) === index);
  return { headerName, headerLines };
}

function shiftSheetStamp(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const pad2 = (value: number) => String(value).padStart(2, "0");
  return `${pad2(at.getDate())}/${pad2(at.getMonth() + 1)}/${at.getFullYear()} ${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
}

/** A count on paper: 12 rather than 12.000, and 1.5 when a line was half a portion. */
function printQuantity(value: number): string {
  const count = Number(value ?? 0);
  if (!Number.isFinite(count)) return "0";
  return Number.isInteger(count) ? String(count) : String(Number(count.toFixed(3)));
}

/**
 * The shift close on paper. It prints from the same place the tickets do (an
 * off-screen frame handed to the browser's print dialog), on the same 80mm roll,
 * and carries the per-method breakdown and the drawer figures the owner signs
 * off on, so a shift can be filed without a screenshot.
 */
export function buildShiftReportHtml(input: ShiftReportInput): string {
  const isArabic = input.language !== "en";
  const tr = (ar: string, en: string) => (isArabic ? ar : en);
  return shiftSheetDocument({
    isArabic,
    title: `${escapePrintHtml(tr("تقرير وردية", "Shift report"))} — ${escapePrintHtml(shiftSheetIdentity(input).headerName)}`,
    css: shiftSheetCss(shiftSheetScale(input)),
    body: shiftCloseSheetBody(input),
  });
}

/** Everything on the close sheet, so the same body can print alone or after the item sheet. */
function shiftCloseSheetBody(input: ShiftReportInput): string {
  const isArabic = input.language !== "en";
  const tr = (ar: string, en: string) => (isArabic ? ar : en);
  const px = shiftSheetScale(input);
  const { headerName, headerLines } = shiftSheetIdentity(input);
  const stamp = shiftSheetStamp;
  const amount = (value: number | null | undefined) => money(Number(value ?? 0), input.currency);
  const methodNames: Record<string, [string, string]> = {
    cash: ["كاش", "Cash"],
    instapay: ["إنستا باي", "InstaPay"],
    card: ["بطاقة", "Card"],
    wallet: ["محفظة", "Wallet"],
    bank_transfer: ["تحويل بنكي", "Bank transfer"],
    other: ["أخرى", "Other"],
  };
  const methodName = (method: string) => {
    const pair = methodNames[method];
    return pair ? tr(pair[0], pair[1]) : method;
  };
  const methodRows = input.methods.length
    ? input.methods
      .filter((row) => Number(row.total) !== 0)
      .map((row) => `<tr>
        <td>${escapePrintHtml(methodName(row.method))}${row.orders_count ? `<small> · ${escapePrintHtml(row.orders_count)}</small>` : ""}</td>
        <td class="amount">${escapePrintHtml(amount(row.total))}</td>
      </tr>`)
      .join("")
    : `<tr><td colspan="2" class="muted">${tr("لا توجد مبيعات محصلة", "No collected sales")}</td></tr>`;
  const drawerRows: Array<[string, string]> = [
    [tr("رصيد الفتح", "Opening balance"), amount(input.openingBalance)],
    [tr("داخل الدرج (كاش)", "Cash in the drawer"), amount(input.methods.find((row) => row.method === "cash")?.total ?? 0)],
    [tr("سحوبات نقدية", "Cash withdrawals"), amount(input.withdrawals)],
    [tr("إضافات نقدية", "Cash deposits"), amount(input.deposits)],
    [tr("مرتجع نقدي", "Cash refunded"), amount(input.cashRefunded ?? 0)],
    ...(Number(input.cashExpenses ?? 0) !== 0
      ? ([[tr("مصروفات من الدرج", "Paid from the drawer"), amount(input.cashExpenses)]] as Array<[string, string]>)
      : []),
    [tr("المتوقع في الدرج", "Expected in the drawer"), amount(input.expected)],
  ];
  if (input.counted != null) drawerRows.push([tr("المعدود فعليًا", "Counted"), amount(input.counted)]);
  // A minus sign in front of an Arabic figure jumps to the wrong end of the
  // number when the line is reordered, so the difference says what it is.
  if (input.variance != null) {
    drawerRows.push([
      tr("الفرق", "Difference"),
      input.variance === 0
        ? tr("مطابق", "Matched")
        : input.variance < 0
          ? `${tr("عجز", "Short")} ${amount(Math.abs(input.variance))}`
          : `${tr("زيادة", "Over")} ${amount(input.variance)}`,
    ]);
  }
  // The drawer table above totals what left the drawer; this names it. A cashier
  // who paid four wages at the till needs to read the four names on the sheet,
  // not just the 1,350 they add up to.
  const drawerLines = (input.drawerLines ?? []).filter((line) => Number(line.amount ?? 0) !== 0);
  const drawerOutTotal = drawerLines.reduce((sum, line) => sum + Number(line.amount ?? 0), 0);
  const drawerLineRows = drawerLines
    .map((line) => `<tr>
        <td>${escapePrintHtml(String(line.label ?? "").trim() || tr("سحب من الدرج", "Cash out"))}${line.who ? `<small> · ${escapePrintHtml(line.who)}</small>` : ""}</td>
        <td class="amount">${escapePrintHtml(amount(line.amount))}</td>
      </tr>`)
    .join("");
  const outside = input.methods
    .filter((row) => row.method !== "cash")
    .reduce((sum, row) => sum + Number(row.total ?? 0), 0);
  const notes: string[] = [];
  if (input.splitCount && input.splitCount > 0) {
    notes.push(`${tr("فواتير مقسومة", "Split bills")}: ${input.splitCount} · ${amount(input.splitTotal ?? 0)}`);
  }
  if (outside > 0) {
    notes.push(`${tr("محصّل خارج الدرج", "Collected outside the drawer")}: ${amount(outside)}`);
  }
  if (input.lateCount && input.lateCount > 0) {
    notes.push(`${tr("بيعات أوفلاين وصلت متأخرة", "Late offline sales")}: ${input.lateCount} · ${amount(input.lateTotal ?? 0)}`);
  }
  if (input.unpaidCount > 0) {
    notes.push(`${tr("طلبات غير محصلة", "Uncollected orders")}: ${input.unpaidCount} · ${amount(input.unpaidTotal)}`);
  }
  if (input.refundsTotal && input.refundsTotal > 0) {
    notes.push(`${tr("إجمالي المرتجعات", "Refunds")}: ${amount(input.refundsTotal)}`);
  }
  // A shift that took a percentage discount says so here, next to the discount
  // total, so the owner can tell a 10% bill from a 10-pound one. A shift with
  // only fixed discounts prints exactly as it did before.
  const percentBills = Number(input.discountPercentBills ?? 0);
  const percentPart = Number(input.discountPercentPart ?? 0);
  const amountPart = Number(input.discountAmountPart ?? 0);
  const percentDiscountRows = percentBills > 0
    ? `<table class="discounts">
    <tr><td>${escapePrintHtml(tr("خصم مبلغ ثابت", "Fixed-amount discounts"))}</td><td class="amount">${escapePrintHtml(amount(amountPart))}</td></tr>
    <tr><td>${escapePrintHtml(tr("خصم نسبة %", "Percentage discounts"))}<small> · ${escapePrintHtml(percentBills)}</small></td><td class="amount">${escapePrintHtml(amount(percentPart))}</td></tr>
  </table>`
    : "";
  const printedAt = input.printedAt ?? new Date().toISOString();

  return `
  <div class="head">
    <h1>${escapePrintHtml(headerName)}</h1>
    ${headerLines.map((line) => `<p>${escapePrintHtml(line)}</p>`).join("")}
  </div>

  <div class="title">${escapePrintHtml(tr("تقرير إغلاق وردية", "Shift close report"))}</div>
  <div class="window">${escapePrintHtml(stamp(input.openedAt))} — ${escapePrintHtml(stamp(input.closedAt))}</div>

  <div class="big">
    <span>${escapePrintHtml(tr("المبيعات المحصلة", "Collected sales"))}</span>
    <b>${escapePrintHtml(amount(input.sales))}</b>
  </div>
  ${Number(input.refundsTotal ?? 0) > 0 ? `<div class="big sub">
    <span>${escapePrintHtml(tr("صافي بعد المرتجعات", "Net after refunds"))}</span>
    <b>${escapePrintHtml(amount(Math.round((Number(input.sales || 0) - Number(input.refundsTotal || 0)) * 100) / 100))}</b>
  </div>` : ""}

  <div class="grid">
    <div><span>${escapePrintHtml(tr("طلبات", "Orders"))}</span><b>${escapePrintHtml(input.ordersCount)}</b></div>
    <div><span>${escapePrintHtml(tr("خصم", "Discount"))}</span><b>${escapePrintHtml(amount(input.discount))}</b></div>
    <div><span>${escapePrintHtml(tr("ضريبة", "Tax"))}</span><b>${escapePrintHtml(amount(input.tax))}</b></div>
    <div><span>${escapePrintHtml(tr("خدمة", "Service"))}</span><b>${escapePrintHtml(amount(input.service ?? 0))}</b></div>
  </div>
  ${percentDiscountRows}

  <h2>${escapePrintHtml(tr("طرق الدفع", "Payment methods"))}</h2>
  <table>${methodRows}</table>

  <h2>${escapePrintHtml(tr("الدرج", "Drawer"))}</h2>
  <table>
    ${drawerRows.map(([label, value]) => `<tr><td>${escapePrintHtml(label)}</td><td class="amount">${escapePrintHtml(value)}</td></tr>`).join("")}
  </table>

  ${drawerLines.length
    ? `<h2>${escapePrintHtml(tr("اللي خرج من الدرج", "Money out of the drawer"))}</h2>
  <table>
    ${drawerLineRows}
    <tr><td><b>${escapePrintHtml(tr("الإجمالي", "Total"))}</b></td><td class="amount"><b>${escapePrintHtml(amount(drawerOutTotal))}</b></td></tr>
  </table>`
    : ""}

  ${notes.length ? `<h2>${escapePrintHtml(tr("ملاحظات", "Notes"))}</h2><ul>${notes.map((note) => `<li>${escapePrintHtml(note)}</li>`).join("")}</ul>` : ""}

  <div class="foot">
    ${escapePrintHtml(tr("طُبع", "Printed"))}: ${escapePrintHtml(stamp(printedAt))}<br />
    CAFE OS
  </div>
`;
}

/**
 * One line of money that left the drawer during a shift, as the till recorded
 * it: a cash withdrawal with the reason that was typed, or a cash expense saved
 * in the expenses ledger against that shift.
 */
export type DrawerOutLine = {
  kind: "withdrawal" | "expense";
  amount: number;
  /** What it was for: the reason typed at the till, or the expense's description. */
  label?: string | null;
  at?: string | null;
  /** Who recorded it, when the name is known. */
  who?: string | null;
};

/** Every item sold in a shift, with the count, the price and the value. */
export type ShiftItemsReportInput = {
  cafeName: string;
  branchName?: string;
  currency: string;
  language?: "ar" | "en";
  settings?: CafePrintSettings | null;
  openedAt: string;
  closedAt: string;
  items: Array<{ category?: string | null; name: string; quantity: number; unit_price: number; total: number }>;
  /** Who rang up the bills, with the count and value each of them sold. */
  staff?: Array<{ name: string; orders_count?: number; items_count: number; sales?: number }>;
  /**
   * What the shift actually collected. Discounts, tax and service mean the item
   * value and the collected sales differ, so the sheet says both instead of
   * leaving the cashier with two numbers that do not match.
   */
  collectedSales?: number;
  printedAt?: string;
};

/**
 * The second sheet of a shift close: what was sold, best-selling first, and who
 * sold it. It reads the same shift_summary answer as the close sheet, so the
 * item total and the collected sales on the two sheets are the same numbers.
 */
export function buildShiftItemsReportHtml(input: ShiftItemsReportInput): string {
  const isArabic = input.language !== "en";
  const tr = (ar: string, en: string) => (isArabic ? ar : en);
  const px = shiftSheetScale(input);
  return shiftSheetDocument({
    isArabic,
    title: `${escapePrintHtml(tr("مبيعات الأصناف", "Item sales"))} — ${escapePrintHtml(shiftSheetIdentity(input).headerName)}`,
    css: `${shiftSheetCss(px)}${shiftItemsExtraCss(px)}`,
    body: shiftItemsSheetBody(input),
  });
}

function shiftItemsSheetBody(input: ShiftItemsReportInput): string {
  const isArabic = input.language !== "en";
  const tr = (ar: string, en: string) => (isArabic ? ar : en);
  const px = shiftSheetScale(input);
  const { headerName, headerLines } = shiftSheetIdentity(input);
  const stamp = shiftSheetStamp;
  const amount = (value: number | null | undefined) => money(Number(value ?? 0), input.currency);

  const items = (input.items ?? [])
    .map((row) => ({
      name: (row.name ?? "").trim() || tr("صنف بدون اسم", "Unnamed item"),
      category: (row.category ?? "").trim(),
      quantity: Number(row.quantity ?? 0),
      unitPrice: Number(row.unit_price ?? 0),
      total: Number(row.total ?? 0),
    }))
    .sort((a, b) => b.quantity - a.quantity || b.total - a.total || a.name.localeCompare(b.name));
  const totalQuantity = items.reduce((sum, row) => sum + row.quantity, 0);
  const totalValue = items.reduce((sum, row) => sum + row.total, 0);

  const staff = (input.staff ?? [])
    .map((row) => ({
      name: (row.name ?? "").trim() || tr("موظف غير معروف", "Unknown staff"),
      orders: Number(row.orders_count ?? 0),
      items: Number(row.items_count ?? 0),
      sales: Number(row.sales ?? 0),
    }))
    .sort((a, b) => b.items - a.items || b.sales - a.sales || a.name.localeCompare(b.name));

  const itemRows = items.length
    ? items.map((row) => `<tr>
        <td>${escapePrintHtml(row.name)}<small class="line">${escapePrintHtml(printQuantity(row.quantity))} × ${escapePrintHtml(amount(row.unitPrice))}${row.category ? ` · ${escapePrintHtml(row.category)}` : ""}</small></td>
        <td class="amount">${escapePrintHtml(amount(row.total))}</td>
      </tr>`).join("")
    : `<tr><td colspan="2" class="muted">${tr("مفيش أصناف مباعة في الوردية دي", "No items sold in this shift")}</td></tr>`;

  const staffRows = staff.length
    ? staff.map((row) => `<tr>
        <td>${escapePrintHtml(row.name)}<small class="line">${escapePrintHtml(`${printQuantity(row.items)} ${tr("صنف", "items")} · ${printQuantity(row.orders)} ${tr("طلب", "bills")}`)}</small></td>
        <td class="amount">${escapePrintHtml(amount(row.sales))}</td>
      </tr>`).join("")
    : `<tr><td colspan="2" class="muted">${tr("الوردية مش مسجّلة باسم موظف، فمفيش تقسيم بالموظفين", "The shift records no staff, so there is no per-employee split")}</td></tr>`;

  const collected = input.collectedSales == null ? null : Number(input.collectedSales);
  const reconciliation = collected != null && Math.abs(collected - totalValue) >= 0.01
    ? `<tr><td class="muted">${escapePrintHtml(tr("المبيعات المحصلة في الوردية", "Collected in the shift"))}</td><td class="amount muted">${escapePrintHtml(amount(collected))}</td></tr>`
    : "";
  const printedAt = input.printedAt ?? new Date().toISOString();

  return `
  <div class="head">
    <h1>${escapePrintHtml(headerName)}</h1>
    ${headerLines.map((line) => `<p>${escapePrintHtml(line)}</p>`).join("")}
  </div>

  <div class="title">${escapePrintHtml(tr("تقرير مبيعات الأصناف", "Item sales report"))}</div>
  <div class="window">${escapePrintHtml(stamp(input.openedAt))} — ${escapePrintHtml(stamp(input.closedAt))}</div>

  <div class="big">
    <span>${escapePrintHtml(tr("عدد الأصناف المباعة", "Items sold"))}</span>
    <b>${escapePrintHtml(printQuantity(totalQuantity))}</b>
  </div>

  <h2>${escapePrintHtml(tr("الأصناف — الأكثر مبيعًا الأول", "Items — best-selling first"))}</h2>
  <table class="items-table">${itemRows}</table>
  <table class="totals">
    <tr><td>${escapePrintHtml(tr("الإجمالي", "Total"))} · ${escapePrintHtml(printQuantity(totalQuantity))} ${escapePrintHtml(tr("صنف", "items"))}</td><td class="amount">${escapePrintHtml(amount(totalValue))}</td></tr>
    ${reconciliation}
  </table>

  <h2>${escapePrintHtml(tr("الموظفين", "Staff"))}</h2>
  <table class="items-table">${staffRows}</table>

  <div class="foot">
    ${escapePrintHtml(tr("طُبع", "Printed"))}: ${escapePrintHtml(stamp(printedAt))}<br />
    CAFE OS
  </div>
`;
}

/**
 * The close of a shift hands the printer two sheets: the close report, then the
 * item sales. They go as one print job with a page break between them, because
 * a second print() call on the same tab is refused by the browser and the
 * cashier would be left holding one sheet.
 */
export function buildShiftClosePackHtml(shift: ShiftReportInput, items: ShiftItemsReportInput): string {
  const isArabic = shift.language !== "en";
  const px = shiftSheetScale(shift);
  const headerName = shiftSheetIdentity(shift).headerName;
  const title = isArabic ? "تقرير وردية" : "Shift report";
  return shiftSheetDocument({
    isArabic,
    title: `${escapePrintHtml(title)} — ${escapePrintHtml(headerName)}`,
    css: `${shiftSheetCss(px)}${shiftItemsExtraCss(px)}
  .sheet-next { break-before: page; page-break-before: always; }
`,
    body: `${shiftCloseSheetBody(shift)}
<div class="sheet-next">${shiftItemsSheetBody(items)}</div>`,
  });
}

/** Everything the refund slip needs; the money already went back when it prints. */
export type RefundSlipInput = {
  cafeName: string;
  currency: string;
  language?: "ar" | "en";
  settings?: CafePrintSettings | null;
  orderNumber: number | string;
  tableLabel?: string | null;
  refundedAt: string;
  amount: number;
  reason: string;
  restocked: boolean;
  cashierName?: string | null;
  items: Array<{ name: string; quantity: number; amount: number }>;
};

/**
 * The paper the guest leaves with when money goes back: which bill, what came
 * back, why, and who handed it over. Same 80mm stock as the bill, and short
 * enough that the printer never cuts a line in half.
 */
export function buildRefundSlipHtml(input: RefundSlipInput): string {
  const isArabic = input.language !== "en";
  const tr = (ar: string, en: string) => (isArabic ? ar : en);
  const scale = input.settings?.font_size === "small" ? 0.9 : input.settings?.font_size === "large" ? 1.18 : 1;
  const px = (base: number) => `${Math.round(base * scale * 10) / 10}px`;
  const amount = (value: number) => Number(value || 0).toFixed(2);
  const currencyLabel = isArabic ? (input.currency === "EGP" ? "ج.م" : input.currency) : input.currency;
  const headerName = (input.settings?.header_name ?? "").trim() || input.cafeName;
  const when = new Date(input.refundedAt);
  const stamp = Number.isNaN(when.getTime())
    ? ""
    : `${String(when.getDate()).padStart(2, "0")}/${String(when.getMonth() + 1).padStart(2, "0")}/${when.getFullYear()} · ${String(when.getHours() % 12 === 0 ? 12 : when.getHours() % 12).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")} ${when.getHours() < 12 ? tr("ص", "AM") : tr("م", "PM")}`;
  const itemRows = input.items
    .map(
      (item) => `<tr><td>${escapePrintHtml(item.name)}</td><td class="num">${escapePrintHtml(item.quantity)}</td><td class="num">${amount(item.amount)}</td></tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${isArabic ? "ar" : "en"}" dir="${isArabic ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapePrintHtml(tr("إيصال مرتجع", "Refund slip"))} #${escapePrintHtml(input.orderNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body { width: 74mm; margin: 0 auto; color: #111; font: ${px(10)}/1.25 Arial, "Segoe UI", sans-serif; }
  .doc { border: 0.4mm solid #111; }
  .head { text-align: center; padding: 1.6mm; border-bottom: 0.7mm solid #111; }
  .head b { display: block; font-size: ${px(15)}; line-height: 1.15; }
  .head span { display: block; font-size: ${px(10)}; font-weight: 700; margin-top: 0.6mm; }
  .rows { display: flex; border-bottom: 0.35mm solid #111; }
  .rows .c { flex: 1 1 0; min-width: 0; display: flex; align-items: baseline; justify-content: space-between; gap: 1mm; padding: 0.9mm 1.3mm; border-inline-start: 0.35mm solid #111; }
  .rows .c:first-child { border-inline-start: 0; }
  .rows span { font-size: ${px(8)}; color: #333; }
  .rows b { font-size: ${px(10)}; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 0.8mm 1.3mm; font-size: ${px(10)}; border-bottom: 0.35mm solid #111; text-align: start; }
  th { font-size: ${px(8)}; border-bottom: 0.55mm solid #111; }
  td.num, th.num { text-align: center; white-space: nowrap; }
  .reason { padding: 1mm 1.3mm; font-size: ${px(9)}; border-bottom: 0.35mm solid #111; }
  .reason span { color: #333; font-size: ${px(8)}; }
  .net { display: flex; align-items: baseline; justify-content: space-between; gap: 2mm; padding: 1.2mm 1.6mm; border-bottom: 0.35mm solid #111; }
  .net span { font-size: ${px(11)}; font-weight: 800; }
  .net b { font-size: ${px(17)}; font-weight: 800; white-space: nowrap; }
  .net b small { font-size: ${px(9)}; }
  .foot { text-align: center; font-size: ${px(8)}; color: #333; padding: 1mm 1.3mm; }
</style>
</head>
<body>
<div class="doc">
  <div class="head">
    <b>${escapePrintHtml(headerName)}</b>
    <span>${escapePrintHtml(tr("إيصال مرتجع", "Refund slip"))}</span>
  </div>
  <div class="rows">
    <div class="c"><span>${tr("طلب", "Order")}</span><b>${escapePrintHtml(input.orderNumber)}</b></div>
    ${input.tableLabel ? `<div class="c"><span>${tr("طاولة", "Table")}</span><b>${escapePrintHtml(input.tableLabel)}</b></div>` : ""}
  </div>
  <div class="rows">
    <div class="c"><span>${tr("التاريخ", "Date")}</span><b dir="ltr">${escapePrintHtml(stamp)}</b></div>
    ${input.cashierName ? `<div class="c"><span>${tr("المنفذ", "By")}</span><b>${escapePrintHtml(input.cashierName)}</b></div>` : ""}
  </div>
  <table>
    <thead><tr><th>${tr("الصنف", "Item")}</th><th class="num">${tr("الكمية", "Qty")}</th><th class="num">${tr("المبلغ", "Amount")}</th></tr></thead>
    <tbody>${itemRows}</tbody>
  </table>
  <div class="reason"><span>${tr("السبب", "Reason")}:</span> ${escapePrintHtml(input.reason)}</div>
  <div class="net"><span>${tr("إجمالي المرتجع", "Refunded")}</span><b>${amount(input.amount)} <small>${escapePrintHtml(currencyLabel)}</small></b></div>
  <div class="foot">${escapePrintHtml(input.restocked ? tr("تم إرجاع المخزون", "Stock returned") : tr("بدون إرجاع مخزون", "Stock not returned"))} · CAFE OS</div>
</div>
</body>
</html>`;
}
