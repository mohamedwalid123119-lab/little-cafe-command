// What the commercial center works with: the rows it reads and the shape the
// database hands back. Kept in one place so every panel agrees on the columns.

export type Tenant = { id: string; name: string };
export type Plan = { id: string; name_ar: string };

export type Promotion = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discount_type: "percent" | "fixed";
  discount_value: number;
  starts_at: string | null;
  ends_at: string | null;
  max_redemptions: number | null;
  redemption_count: number;
  plan_id: string | null;
  is_active: boolean;
};

export type BillingRecord = {
  id: string;
  invoice_number: string;
  tenant_id: string;
  subscription_id: string | null;
  amount_egp: number;
  subtotal_egp: number;
  discount_amount_egp: number;
  promotion_id: string | null;
  status: "pending" | "paid" | "void" | "refunded";
  payment_method: string | null;
  reference: string | null;
  description: string | null;
  period_start: string | null;
  period_end: string | null;
  due_at: string | null;
  paid_at: string | null;
  created_at: string;
  tenant: { name: string } | null;
};

export type Feature = {
  id: string;
  feature_key: string;
  label_ar: string;
  description: string | null;
  category: string;
  is_active: boolean;
  sort_order: number;
};

export type SubscriptionOption = {
  id: string;
  tenant_id: string;
  custom_price_egp: number | null;
  current_period_start: string | null;
  current_period_end: string | null;
  plan_snapshot: Record<string, unknown> | null;
  plan: { name_ar: string } | null;
};

export type Expense = {
  id: string;
  expense_date: string;
  category: string;
  description: string;
  vendor: string | null;
  amount_egp: number;
  payment_method: string | null;
  reference: string | null;
  is_recurring: boolean;
  created_at: string;
};

export type FinancialSummary = {
  collected: number;
  outstanding: number;
  overdue: number;
  refunded: number;
  expenses: number;
  net_recorded: number;
  invoice_count: number;
  expense_count: number;
};

export const EMPTY_SUMMARY: FinancialSummary = {
  collected: 0,
  outstanding: 0,
  overdue: 0,
  refunded: 0,
  expenses: 0,
  net_recorded: 0,
  invoice_count: 0,
  expense_count: 0,
};

export const PAYMENT_METHODS: Array<{ value: string; ar: string; en: string }> = [
  { value: "cash", ar: "نقدي", en: "Cash" },
  { value: "bank_transfer", ar: "تحويل بنكي", en: "Bank transfer" },
  { value: "wallet", ar: "محفظة", en: "Wallet" },
  { value: "card", ar: "بطاقة", en: "Card" },
  { value: "other", ar: "أخرى", en: "Other" },
];

export const BILLING_STATUS: Record<string, { ar: string; en: string }> = {
  pending: { ar: "مستحقة", en: "Pending" },
  paid: { ar: "مدفوعة", en: "Paid" },
  void: { ar: "ملغاة", en: "Void" },
  refunded: { ar: "مستردة", en: "Refunded" },
};

export const field = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

/** A date input value (YYYY-MM-DD) as the ISO instant the database stores at noon. */
export function dayToIso(value: string): string | null {
  return value ? new Date(`${value}T12:00:00`).toISOString() : null;
}

export function formatDay(value: string | null, locale: string): string {
  return value ? new Date(value).toLocaleDateString(locale) : "—";
}

/** The first day of a month key, for grouping a ledger by month. */
export function monthKey(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** The last `count` months as keys, newest last. */
export function recentMonths(count: number): string[] {
  const now = new Date();
  const months: string[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - index, 1);
    months.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`);
  }
  return months;
}
