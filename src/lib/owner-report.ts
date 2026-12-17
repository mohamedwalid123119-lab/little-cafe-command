// The daily owner report, as words. Pure functions only: the numbers come in, the
// message text goes out, so this can be tested without a network or a bot token.

export type OwnerReportPayload = {
  cafeName: string;
  currency: string;
  from: string;
  to: string;
  ordersCount: number;
  totalSales: number;
  netSales: number;
  fifoCogs: number | null;
  grossProfit: number | null;
  netProfit: number | null;
  uncostedItems: number;
  expensesTotal: number | null;
  refundsAmount: number | null;
  refundsCount: number | null;
  topItems: { name: string; quantity: number }[];
};

const money = (value: number | null | undefined, currency: string) => {
  const amount = Number(value ?? 0);
  return `${amount.toLocaleString("ar-EG", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currency}`;
};

export function buildOwnerReportText(payload: OwnerReportPayload): string {
  const lines: string[] = [];
  const uncosted = Number(payload.uncostedItems ?? 0);
  const marginNote = uncosted > 0 ? ` (تقديري — ${uncosted} صنف بدون تكلفة)` : "";
  lines.push(`تقرير ${payload.cafeName} — ${payload.to}`);
  lines.push("");
  lines.push(`المبيعات: ${money(payload.netSales, payload.currency)} من ${payload.ordersCount} طلب`);
  if (payload.refundsCount && payload.refundsCount > 0) {
    lines.push(`المرتجعات: ${money(payload.refundsAmount, payload.currency)} (${payload.refundsCount})`);
  }
  if (payload.fifoCogs != null) {
    lines.push(`تكلفة الخامات: ${money(payload.fifoCogs, payload.currency)}`);
  }
  if (payload.grossProfit != null) {
    lines.push(`هامش الربح: ${money(payload.grossProfit, payload.currency)}${marginNote}`);
  } else if (payload.fifoCogs != null) {
    // The margin is sales minus cost of goods; show it even when the cost is partial,
    // but never as a clean figure when items are still uncosted.
    const margin = payload.netSales - payload.fifoCogs;
    lines.push(`هامش الربح: ${money(margin, payload.currency)}${marginNote || " (تقديري)"}`);
  }
  if (payload.expensesTotal != null && payload.expensesTotal > 0) {
    lines.push(`المصروفات: ${money(payload.expensesTotal, payload.currency)}`);
  }
  if (payload.netProfit != null) {
    lines.push(`الربح: ${money(payload.netProfit, payload.currency)}`);
  }
  if (payload.topItems.length > 0) {
    lines.push("");
    lines.push("الأكثر مبيعًا:");
    for (const item of payload.topItems.slice(0, 5)) {
      lines.push(`• ${item.name} — ${item.quantity}`);
    }
  }
  lines.push("");
  lines.push("افتح التقارير في CAFE OS للتفاصيل.");
  return lines.join("\n");
}

// Telegram caps a message at 4096 characters; cut on a line boundary, never mid-word.
export function fitTelegramMessage(text: string, limit = 4000): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastBreak = cut.lastIndexOf("\n");
  return (lastBreak > 0 ? cut.slice(0, lastBreak) : cut) + "\n…";
}

/** The tenant's own clock, for a shift window the owner can recognise. */
function localStamp(iso: string, timeZone: string): string {
  const at = new Date(iso);
  const date = new Intl.DateTimeFormat("ar-EG", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
  return `${date} ${time}`;
}

export type ShiftReportItem = {
  name: string;
  quantity: number;
  unit_price: number;
  total: number;
  category?: string | null;
};

export type ShiftReportStaff = {
  name: string;
  orders_count: number;
  items_count: number;
  sales: number;
};

/**
 * One line of money that left the drawer, as the till recorded it: a cash
 * withdrawal with the reason that was typed, or a cash expense saved in the
 * expenses ledger against that shift.
 */
export type ShiftDrawerLine = {
  kind?: string | null;
  amount?: number | null;
  label?: string | null;
  at?: string | null;
  who?: string | null;
};

export type ShiftReportPayload = {
  cafeName: string;
  currency: string;
  timeZone: string;
  openedAt: string;
  closedAt: string;
  ordersCount: number;
  sales: number;
  /** Every method the shift took, with how many bills paid each way. */
  methods?: Array<{ method: string; total: number; ordersCount?: number }>;
  /** Offline bills that reached the server after the shift they were taken in closed. */
  lateOrders?: number;
  openingBalance?: number | null;
  expectedBalance: number | null;
  closingBalance: number | null;
  discount?: number | null;
  tax?: number | null;
  service?: number | null;
  drawer?: {
    cash_in?: number;
    outside?: number;
    withdrawals?: number;
    deposits?: number;
    cash_refunded?: number;
    expenses?: number;
    /** The withdrawals and cash expenses line by line, with the reason. */
    lines?: ShiftDrawerLine[] | null;
  } | null;
  /** What was sold in the shift, best-selling first. */
  items?: ShiftReportItem[];
  /** Who rang the bills up, with what each of them sold. */
  staff?: ShiftReportStaff[];
  splitBills?: { count: number; total: number } | null;
  unpaid?: { count: number; total: number } | null;
  refunds?: { count: number; total: number } | null;
};

/** Money as the paper shows it: two decimals, Latin digits, the cafe's currency. */
const sheetMoney = (value: number | null | undefined, currency: string) =>
  `${Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

/** A count on paper: 12 rather than 12.000, and 1.5 when a line was half a portion. */
const sheetQuantity = (value: number | null | undefined) => {
  const count = Number(value ?? 0);
  if (!Number.isFinite(count)) return "0";
  return Number.isInteger(count) ? String(count) : String(Number(count.toFixed(3)));
};

/** The shift window, in the tenant's own clock, with digits an Egyptian reader expects. */
function sheetStamp(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
  return `${date} ${time}`;
}

const SHIFT_METHOD_NAMES: Record<string, string> = {
  cash: "كاش",
  instapay: "إنستا باي",
  card: "بطاقة",
  wallet: "محفظة",
  bank_transfer: "تحويل بنكي",
  other: "أخرى",
};

/**
 * One message per closed shift, carrying what the two printed sheets carry: the
 * collected sales and the drawer, then the items best-selling first and who sold
 * them. It is built from the same shift figures the sheets read, so the owner can
 * check the message against the paper without reconciling two sets of numbers.
 */
export function buildShiftReportText(payload: ShiftReportPayload): string {
  const currency = payload.currency;
  const lines: string[] = [];
  lines.push(`تقرير تقفيل الوردية — ${payload.cafeName}`);
  lines.push(`${sheetStamp(payload.openedAt, payload.timeZone)} — ${sheetStamp(payload.closedAt, payload.timeZone)}`);
  lines.push("");
  lines.push(`المبيعات المحصلة: ${sheetMoney(payload.sales, currency)}`);
  // A shift that gave money back says what it kept, next to what it collected.
  if (Number(payload.refunds?.total ?? 0) > 0) {
    const netAfterRefunds = Math.round((Number(payload.sales || 0) - Number(payload.refunds?.total || 0)) * 100) / 100;
    lines.push(`صافي بعد المرتجعات: ${sheetMoney(netAfterRefunds, currency)}`);
  }

  const facts = [`طلبات: ${payload.ordersCount}`, `خصم: ${sheetMoney(payload.discount, currency)}`, `ضريبة: ${sheetMoney(payload.tax, currency)}`];
  if (Number(payload.service ?? 0) !== 0) facts.push(`خدمة: ${sheetMoney(payload.service, currency)}`);
  lines.push(facts.join(" · "));

  const methods = (payload.methods ?? []).filter((row) => Number(row.total) !== 0);
  lines.push("");
  lines.push("طرق الدفع");
  if (methods.length > 0) {
    for (const row of [...methods].sort((a, b) => Number(b.total) - Number(a.total))) {
      const name = SHIFT_METHOD_NAMES[row.method] ?? row.method;
      const bills = row.ordersCount ? ` · ${row.ordersCount} طلب` : "";
      lines.push(`· ${name}${bills}: ${sheetMoney(row.total, currency)}`);
    }
  } else {
    lines.push("· لا توجد مبيعات محصلة");
  }

  const drawer = payload.drawer ?? {};
  const cashIn = drawer.cash_in != null
    ? Number(drawer.cash_in)
    : Number(methods.find((row) => row.method === "cash")?.total ?? 0);
  lines.push("");
  lines.push("الدرج");
  lines.push(`· رصيد الفتح: ${sheetMoney(payload.openingBalance, currency)}`);
  lines.push(`· داخل الدرج (كاش): ${sheetMoney(cashIn, currency)}`);
  lines.push(`· سحوبات نقدية: ${sheetMoney(drawer.withdrawals, currency)}`);
  lines.push(`· إضافات نقدية: ${sheetMoney(drawer.deposits, currency)}`);
  if (Number(drawer.cash_refunded ?? 0) !== 0) {
    lines.push(`· مرتجع نقدي: ${sheetMoney(drawer.cash_refunded, currency)}`);
  }
  if (Number(drawer.expenses ?? 0) !== 0) {
    lines.push(`· مصروفات من الدرج: ${sheetMoney(drawer.expenses, currency)}`);
  }
  if (payload.expectedBalance != null) {
    lines.push(`· المتوقع في الدرج: ${sheetMoney(payload.expectedBalance, currency)}`);
  }
  if (payload.closingBalance != null) {
    lines.push(`· المعدود فعليًا: ${sheetMoney(payload.closingBalance, currency)}`);
    if (payload.expectedBalance != null) {
      const variance = Math.round((Number(payload.closingBalance) - Number(payload.expectedBalance)) * 100) / 100;
      lines.push(
        `· الفرق: ${variance === 0 ? "مطابق" : variance < 0 ? `عجز ${sheetMoney(Math.abs(variance), currency)}` : `زيادة ${sheetMoney(variance, currency)}`}`,
      );
    }
  }

  // The drawer block totals what left the drawer; this names it, so the owner can
  // read four wages by name instead of one withdrawal figure.
  const drawerLines = (drawer.lines ?? []).filter((line) => Number(line.amount ?? 0) !== 0);
  if (drawerLines.length > 0) {
    const outTotal = drawerLines.reduce((sum, line) => sum + Number(line.amount ?? 0), 0);
    lines.push("");
    lines.push("اللي خرج من الدرج");
    for (const line of drawerLines) {
      const label = String(line.label ?? "").trim() || "سحب من الدرج";
      const who = line.who ? ` (${line.who})` : "";
      lines.push(`· ${label}${who}: ${sheetMoney(line.amount, currency)}`);
    }
    lines.push(`· الإجمالي: ${sheetMoney(outTotal, currency)}`);
  }

  const outside = Number(drawer.outside ?? methods.filter((row) => row.method !== "cash").reduce((sum, row) => sum + Number(row.total ?? 0), 0));
  const notes: string[] = [];
  if (outside > 0) notes.push(`محصّل خارج الدرج: ${sheetMoney(outside, currency)}`);
  if (Number(payload.splitBills?.count ?? 0) > 0) {
    notes.push(`فواتير مقسومة: ${payload.splitBills?.count} · ${sheetMoney(payload.splitBills?.total, currency)}`);
  }
  if (Number(payload.unpaid?.count ?? 0) > 0) {
    notes.push(`طلبات غير محصلة: ${payload.unpaid?.count} · ${sheetMoney(payload.unpaid?.total, currency)}`);
  }
  if (Number(payload.refunds?.count ?? 0) > 0) {
    notes.push(`مرتجعات: ${payload.refunds?.count} · ${sheetMoney(payload.refunds?.total, currency)}`);
  }
  if (Number(payload.lateOrders ?? 0) > 0) {
    notes.push(`مبيعات أوفلاين متأخرة: ${payload.lateOrders}`);
  }
  if (notes.length > 0) {
    lines.push("");
    lines.push("ملاحظات");
    for (const note of notes) lines.push(`· ${note}`);
  }

  const items = [...(payload.items ?? [])].sort(
    (a, b) => Number(b.quantity) - Number(a.quantity) || Number(b.total) - Number(a.total) || String(a.name).localeCompare(String(b.name)),
  );
  const itemsQuantity = items.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
  const itemsValue = items.reduce((sum, row) => sum + Number(row.total ?? 0), 0);
  lines.push("");
  lines.push("الأصناف — الأكثر مبيعًا الأول");
  if (items.length > 0) {
    for (const row of items) {
      lines.push(`· ${row.name} ×${sheetQuantity(row.quantity)} · ${sheetMoney(row.unit_price, currency)} = ${sheetMoney(row.total, currency)}`);
    }
    lines.push(`الإجمالي: ${sheetQuantity(itemsQuantity)} صنف · ${sheetMoney(itemsValue, currency)}`);
    if (Math.abs(Number(payload.sales ?? 0) - itemsValue) >= 0.01) {
      lines.push(`المبيعات المحصلة في الوردية: ${sheetMoney(payload.sales, currency)}`);
    }
  } else {
    lines.push("· مفيش أصناف مباعة في الوردية دي");
  }

  const staff = [...(payload.staff ?? [])].sort(
    (a, b) => Number(b.items_count) - Number(a.items_count) || Number(b.sales) - Number(a.sales) || String(a.name).localeCompare(String(b.name)),
  );
  lines.push("");
  lines.push("الموظفين");
  if (staff.length > 0) {
    for (const row of staff) {
      lines.push(`· ${row.name}: ${sheetQuantity(row.items_count)} صنف · ${sheetQuantity(row.orders_count)} طلب · ${sheetMoney(row.sales, currency)}`);
    }
  } else {
    lines.push("· الوردية مش مسجّلة باسم موظف، فمفيش تقسيم بالموظفين");
  }

  return lines.join("\n");
}

/**
 * Telegram refuses a message over 4096 characters, and a busy shift with many
 * items is longer than that. Cut on a line boundary and send the parts in order,
 * so a full report is never silently truncated into a half one.
 */
export function splitTelegramMessage(text: string, limit = 3900): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const cut = rest.slice(0, limit);
    const lastBreak = cut.lastIndexOf("\n");
    const at = lastBreak > 0 ? lastBreak : limit;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n+/, "");
  }
  if (rest.length > 0) parts.push(rest);
  return parts;
}

export type StocktakeReportPayload = {
  cafeName: string;
  currency: string;
  branchName: string;
  submittedAt: string;
  timeZone: string;
  itemsCount: number;
  varianceItems: number;
  expectedValue: number;
  countedValue: number;
  varianceValue: number;
};

/**
 * One message per submitted stocktake: what was counted against what the system
 * expected, and what the gap is worth.
 */
export function buildStocktakeReportText(payload: StocktakeReportPayload): string {
  const lines: string[] = [];
  lines.push(`تقرير جرد ${payload.cafeName}`);
  lines.push(`${payload.branchName} — ${localStamp(payload.submittedAt, payload.timeZone)}`);
  lines.push("");
  lines.push(`الأصناف: ${payload.itemsCount} · فيها فرق: ${payload.varianceItems}`);
  lines.push(`قيمة المتوقع: ${money(payload.expectedValue, payload.currency)}`);
  lines.push(`قيمة الفعلي: ${money(payload.countedValue, payload.currency)}`);
  lines.push(
    payload.varianceValue === 0
      ? "الفرق: مطابق"
      : `الفرق: ${money(payload.varianceValue, payload.currency)}`,
  );
  lines.push("");
  lines.push("افتح المخزون في CAFE OS للتفاصيل.");
  return lines.join("\n");
}
