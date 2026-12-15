// Pure point-of-sale helpers. The database (public.create_sale) re-prices every order;
// computeTotals mirrors its formula so the cashier sees the same total that gets saved.

export interface CartLine {
  variantId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  notes?: string;
  /** "barista" or "shisha", from the category the item was picked under. */
  station?: string | null;
}

/**
 * What an Egyptian cafe actually takes at the till. The database accepts the same
 * list; a bill may be paid by more than one of them at once.
 */
export const PAYMENT_METHODS = ["cash", "instapay", "card", "wallet", "bank_transfer", "other"] as const;

/**
 * What a cashier may pick today. "أخرى" was removed at the cafe's request: a bill
 * booked as "أخرى" never reached the drawer, and a cashier who could not find the
 * real method used it for cash. Payments already recorded as "أخرى" keep their
 * name and their place in every report, because the labels below still cover them.
 */
export const SELECTABLE_PAYMENT_METHODS = ["cash", "instapay", "card", "wallet", "bank_transfer"] as const;
export type SelectablePaymentMethod = (typeof SELECTABLE_PAYMENT_METHODS)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "كاش",
  instapay: "إنستا باي",
  card: "بطاقة",
  wallet: "محفظة",
  bank_transfer: "تحويل بنكي",
  other: "أخرى",
};

/** The same names in English, for a cafe that prints in English. */
export const PAYMENT_METHOD_LABELS_EN: Record<PaymentMethod, string> = {
  cash: "Cash",
  instapay: "InstaPay",
  card: "Card",
  wallet: "Wallet",
  bank_transfer: "Bank transfer",
  other: "Other",
};

/** One line of a bill: this method carried this much of it. */
export interface PaymentPart {
  method: PaymentMethod;
  amount: number;
}

/** Amounts typed into a field per method, as the cashier leaves them. */
export type PaymentFields = Partial<Record<PaymentMethod, string>>;

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** What the typed fields add up to, ignoring empty ones. */
export function partsTotal(fields: PaymentFields): number {
  return r2(PAYMENT_METHODS.reduce((sum, method) => {
    const value = Number(fields[method] ?? 0);
    return sum + (Number.isFinite(value) && value > 0 ? value : 0);
  }, 0));
}

/** The bill's parts, in the order the till shows them, without the empty fields. */
export function partsFromFields(fields: PaymentFields, total: number): PaymentPart[] {
  const parts = PAYMENT_METHODS
    .map((method) => {
      const value = Number(fields[method] ?? 0);
      return { method, amount: Number.isFinite(value) && value > 0 ? r2(value) : 0 };
    })
    .filter((part) => part.amount > 0);
  const sum = r2(parts.reduce((s, part) => s + part.amount, 0));
  // A fraction of a piastre from the cashier's typing lands on the largest part,
  // so the bill the database sees always adds up to its own total.
  if (parts.length > 0 && Math.abs(sum - r2(total)) > 0 && Math.abs(sum - r2(total)) < 0.05) {
    const largest = parts.reduce((a, b) => (b.amount > a.amount ? b : a));
    largest.amount = r2(largest.amount + (r2(total) - sum));
  }
  return parts.filter((part) => part.amount > 0);
}

/** How far the typed fields are from the bill: positive means still owed. */
export function partsRemaining(fields: PaymentFields, total: number): number {
  return r2(r2(total) - partsTotal(fields));
}

/** The method that carried the most of a bill, used to default a refund. */
export function dominantMethod(parts: PaymentPart[]): PaymentMethod | null {
  if (parts.length === 0) return null;
  return parts.reduce((a, b) => (b.amount > a.amount ? b : a)).method;
}

/** «كاش ٥٠ + إنستا باي ١٠٠» — the bill's payment as one readable line. */
export function describeParts(
  parts: PaymentPart[],
  labels: Record<string, string> = PAYMENT_METHOD_LABELS,
): string {
  return parts
    .map((part) => `${labels[part.method] ?? part.method} ${r2(part.amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}`)
    .join(" + ");
}
export const ORDER_TYPES = ["dine_in", "takeaway", "delivery"] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

/** Max lines and quantity per line accepted by the database. */
export const MAX_LINES = 100;
export const MAX_QTY = 1000;

export function addToCart(lines: CartLine[], item: Omit<CartLine, "quantity">, qty = 1): CartLine[] {
  const existing = lines.find((l) => l.variantId === item.variantId);
  if (existing) return setQuantity(lines, item.variantId, existing.quantity + qty);
  if (lines.length >= MAX_LINES) return lines;
  return [...lines, { ...item, quantity: Math.min(qty, MAX_QTY) }];
}

/** Sets a line's quantity; zero or less removes the line. */
export function setQuantity(lines: CartLine[], variantId: string, quantity: number): CartLine[] {
  if (quantity <= 0) return removeLine(lines, variantId);
  return lines.map((l) => (l.variantId === variantId ? { ...l, quantity: Math.min(quantity, MAX_QTY) } : l));
}

export function removeLine(lines: CartLine[], variantId: string): CartLine[] {
  return lines.filter((l) => l.variantId !== variantId);
}

export const lineTotal = (l: CartLine) => r2(l.quantity * l.unitPrice);
export const itemCount = (lines: CartLine[]) => lines.reduce((s, l) => s + l.quantity, 0);

export interface Totals {
  subtotal: number;
  discount: number;
  service: number;
  tax: number;
  total: number;
}

/**
 * Same rules as public.create_sale: discount capped to subtotal, the service charge
 * taken on the discounted items, then VAT on the items plus the service, whether the
 * menu prices include VAT or the VAT is added on top.
 */
export function computeTotals(lines: CartLine[], discount: number, vatPercent: number, pricesIncludeVat: boolean, servicePercent = 0): Totals {
  const subtotal = r2(lines.reduce((s, l) => s + lineTotal(l), 0));
  const disc = r2(Math.min(Math.max(Number.isFinite(discount) ? discount : 0, 0), subtotal));
  const vat = Number(vatPercent) || 0;
  const service = r2(((subtotal - disc) * (Number(servicePercent) || 0)) / 100);
  if (pricesIncludeVat) {
    const total = r2(subtotal - disc + service);
    return { subtotal, discount: disc, service, tax: r2(total - total / (1 + vat / 100)), total };
  }
  const tax = r2(((subtotal - disc + service) * vat) / 100);
  return { subtotal, discount: disc, service, tax, total: r2(subtotal - disc + service + tax) };
}

/** Change to hand back for a cash payment; null when the amount received is not enough. */
export function changeDue(total: number, received: number): number | null {
  if (!Number.isFinite(received) || received < total) return null;
  return r2(received - total);
}

/** Payload for public.create_sale. */
export const saleItems = (lines: CartLine[]) => lines.map((l) => ({ variant_id: l.variantId, quantity: l.quantity, ...(l.notes != null ? { notes: l.notes } : {}) }));

/** Shared reporting predicate: matches Supabase paid-order filters. */
export function isPaidOrder(order: {
  status: string;
  payment_status?: string | null;
  deleted_at?: string | null;
}): boolean {
  return !order.deleted_at
    && (order.payment_status === "paid" || (order.status === "completed" && order.payment_status == null))
    && order.status !== "cancelled"
    && order.status !== "refunded";
}

/** Expected cash in the drawer: opening balance + collected cash orders in the shift. */
export function expectedCash(opening: number, orders: {
  status: string;
  payment_status?: string | null;
  payment_method: string | null;
  total: number;
  deleted_at?: string | null;
}[]) {
  return r2(opening + orders
    .filter((o) => isPaidOrder(o) && o.payment_method === "cash")
    .reduce((s, o) => s + Number(o.total), 0));
}
