// The till's payment panel: one field per method, so a customer can hand over
// 50 cash and 100 InstaPay on the same bill. The panel is presentational on
// purpose — the cashier screen owns the numbers, and this only shows them.

import {
  PAYMENT_METHOD_LABELS,
  SELECTABLE_PAYMENT_METHODS,
  partsTotal,
  type PaymentFields,
  type PaymentMethod,
} from "@/lib/pos";

export type PaymentMethodsPanelProps = {
  total: number;
  currency: string;
  fields: PaymentFields;
  onChange: (method: PaymentMethod, value: string) => void;
  /** Puts whatever is left of the bill on the cash field. */
  onFillCash: () => void;
  onClear: () => void;
  /** What the customer handed over, cash only; empty when the cashier is not there yet. */
  received?: string;
  onReceivedChange?: (value: string) => void;
  disabled?: boolean;
  error?: string | null;
};

const money = (value: number, currency: string) =>
  `${Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency}`;

export function PaymentMethodsPanel({
  total,
  currency,
  fields,
  onChange,
  onFillCash,
  onClear,
  received,
  onReceivedChange,
  disabled,
  error,
}: PaymentMethodsPanelProps) {
  const typed = partsTotal(fields);
  const remaining = Math.round((total - typed + Number.EPSILON) * 100) / 100;
  const cashPart = Math.max(0, Number(fields.cash ?? 0) || 0);
  const receivedValue = Number(received ?? 0) || 0;
  const change = cashPart > 0 && receivedValue > 0 && receivedValue > cashPart
    ? Math.round((receivedValue - cashPart) * 100) / 100
    : null;
  const exact = Math.abs(remaining) < 0.005 && typed > 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="font-bold">طريقة الدفع</p>
        <button
          type="button"
          onClick={onClear}
          disabled={disabled}
          className="rounded-lg border px-2 py-1 text-xs font-bold disabled:opacity-40"
        >
          تصفير
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border">
        {SELECTABLE_PAYMENT_METHODS.map((method) => (
          <label
            key={method}
            className="flex items-center justify-between gap-2 border-b px-3 py-2 last:border-b-0"
          >
            <span className="text-sm font-semibold">{PAYMENT_METHOD_LABELS[method]}</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={fields[method] ?? ""}
              onChange={(event) => onChange(method, event.target.value)}
              disabled={disabled}
              placeholder="0"
              aria-label={PAYMENT_METHOD_LABELS[method]}
              className="h-9 w-28 rounded-lg border bg-background px-2 text-center text-sm font-bold tabular-nums disabled:opacity-50"
            />
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onFillCash}
          disabled={disabled}
          className="rounded-xl border border-primary px-3 py-2 text-sm font-bold text-primary disabled:opacity-40"
        >
          كاش كامل
        </button>
        <span className="text-xs text-muted-foreground">يحط الباقي كله على الكاش</span>
      </div>

      <div className="rounded-xl bg-muted/50 p-3 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">المطلوب</span>
          <b className="tabular-nums">{money(total, currency)}</b>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">المكتوب</span>
          <b className="tabular-nums">{money(typed, currency)}</b>
        </div>
        <div className={`mt-1 flex justify-between border-t pt-1 ${exact ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}`}>
          <span>{exact ? "مطابق" : remaining > 0 ? "ناقص" : "زيادة"}</span>
          <b className="tabular-nums">{money(Math.abs(remaining), currency)}</b>
        </div>
      </div>

      {onReceivedChange && cashPart > 0 && (
        <div className="rounded-xl border border-dashed p-3">
          <label className="flex items-center justify-between gap-2 text-sm font-semibold">
            المستلم كاش
            <input
              type="number"
              inputMode="decimal"
              min="0"
              value={received ?? ""}
              onChange={(event) => onReceivedChange(event.target.value)}
              disabled={disabled}
              placeholder={String(cashPart)}
              className="h-9 w-24 rounded-lg border bg-background px-2 text-center tabular-nums"
            />
          </label>
          <p className="mt-1 text-xs text-muted-foreground">
            {change == null
              ? "الباقي بيتحسب من خانة الكاش بس."
              : `الباقي للعميل: ${money(change, currency)}`}
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      )}
    </div>
  );
}
