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

export type ShiftReportPayload = {
  cafeName: string;
  currency: string;
  timeZone: string;
  openedAt: string;
  closedAt: string;
  ordersCount: number;
  sales: number;
  cashSales: number;
  cardSales: number;
  walletSales: number;
  /** Every method the shift took. When present it replaces the three fixed ones. */
  methods?: Array<{ method: string; total: number }>;
  /** Offline bills that reached the server after the shift they were taken in closed. */
  lateOrders?: number;
  openingBalance: number;
  expectedBalance: number | null;
  closingBalance: number | null;
};

/**
 * One message per closed shift, headed with the cafe and the shift window, so it
 * cannot be mistaken for the daily report or for another shift.
 */
export function buildShiftReportText(payload: ShiftReportPayload): string {
  const lines: string[] = [];
  lines.push(`تقرير وردية ${payload.cafeName}`);
  lines.push(`${localStamp(payload.openedAt, payload.timeZone)} — ${localStamp(payload.closedAt, payload.timeZone)}`);
  lines.push("");
  lines.push(`المبيعات: ${money(payload.sales, payload.currency)} من ${payload.ordersCount} طلب`);
  if (payload.methods && payload.methods.length > 0) {
    const names: Record<string, string> = {
      cash: "كاش",
      instapay: "إنستا باي",
      card: "كارت",
      wallet: "محفظة",
      bank_transfer: "تحويل بنكي",
      other: "أخرى",
    };
    lines.push(payload.methods
      .filter((row) => Number(row.total) !== 0)
      .map((row) => `${names[row.method] ?? row.method}: ${money(row.total, payload.currency)}`)
      .join(" · "));
  } else {
    lines.push(`كاش: ${money(payload.cashSales, payload.currency)} · كارت: ${money(payload.cardSales, payload.currency)} · محفظة: ${money(payload.walletSales, payload.currency)}`);
  }
  if (payload.lateOrders && payload.lateOrders > 0) {
    lines.push(`بيعات أوفلاين وصلت متأخرة: ${payload.lateOrders}`);
  }
  lines.push(`رصيد الفتح: ${money(payload.openingBalance, payload.currency)}`);
  if (payload.expectedBalance != null) {
    lines.push(`المتوقع في الدرج: ${money(payload.expectedBalance, payload.currency)}`);
  }
  if (payload.closingBalance != null) {
    lines.push(`الفعلي عند الإغلاق: ${money(payload.closingBalance, payload.currency)}`);
    if (payload.expectedBalance != null) {
      const variance = Math.round((payload.closingBalance - payload.expectedBalance) * 100) / 100;
      lines.push(variance === 0 ? "فرق الخزنة: مطابق" : `فرق الخزنة: ${money(variance, payload.currency)}`);
    }
  }
  lines.push("");
  lines.push("افتح التقارير في CAFE OS للتفاصيل.");
  return lines.join("\n");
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
