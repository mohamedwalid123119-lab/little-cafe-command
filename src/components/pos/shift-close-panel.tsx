import { useState } from "react";
import { describeTableAge, type OpenShiftTable } from "@/lib/table-orders";

function money(amount: number, currency: string) {
  const formatted = new Intl.NumberFormat("ar-EG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return `${formatted} ${currency}`;
}

export type ShiftClosePanelProps = {
  tables: OpenShiftTable[];
  currency?: string;
  busyKey?: string | null;
  message?: string | null;
  onSettle: (table: OpenShiftTable) => void;
  onVoid: (table: OpenShiftTable, reason: string) => void;
  onCarry: (table: OpenShiftTable) => void;
};

/**
 * The tables that stand between a cashier and a closed shift.
 *
 * The database refuses the close while any of these is open, so this is not a
 * warning: it is the way out. Each table gets one decision — settle it, void it
 * with a reason, or carry it into the shift that will collect the money — and
 * the drawer stays honest whichever the cashier picks.
 */
export function ShiftClosePanel({
  tables,
  currency = "EGP",
  busyKey = null,
  message = null,
  onSettle,
  onVoid,
  onCarry,
}: ShiftClosePanelProps) {
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  if (tables.length === 0) return null;

  const previousShiftCount = tables.filter((table) => table.fromPreviousShift).length;
  const total = tables.reduce((sum, table) => sum + table.total, 0);

  return (
    <section className="rounded-xl border-2 border-amber-500/50 bg-amber-50/60 p-4 dark:bg-amber-950/20">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="font-black text-amber-900 dark:text-amber-200">
            {tables.length} طاولة لسه مفتوحة — الوردية مش هتقفل قبل ما تتقفل
          </h4>
          <p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
            {previousShiftCount > 0
              ? `منها ${previousShiftCount} من ورديات سابقة. `
              : ""}
            لكل طاولة قرار واحد: حصّلها، ألغيها بسبب، أو خليها تكمل على الوردية الجاية.
          </p>
        </div>
        <p className="text-lg font-black text-amber-900 dark:text-amber-200">{money(total, currency)}</p>
      </div>

      {message ? (
        <p className="mt-3 rounded-lg bg-white/70 p-2 text-xs font-semibold text-amber-900 dark:bg-black/20 dark:text-amber-200">
          {message}
        </p>
      ) : null}

      <div className="mt-3 space-y-2">
        {tables.map((table) => {
          const busy = busyKey === table.key;
          const askingReason = reasonFor === table.key;
          return (
            <article key={table.key} className="rounded-lg border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-black">طاولة {table.label}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {table.orderIds.length > 1 ? `${table.orderIds.length} فواتير مفتوحة · ` : ""}
                    {describeTableAge(table.ageMinutes)}
                    {table.fromPreviousShift ? " · من وردية سابقة" : ""}
                  </p>
                </div>
                <p className="font-black text-primary">{money(table.total, currency)}</p>
              </div>

              {askingReason ? (
                <div className="mt-3 space-y-2 rounded-lg border border-red-300 bg-red-50 p-2 dark:bg-red-950/30">
                  <label className="block text-xs font-bold text-red-800 dark:text-red-200">
                    سبب الإلغاء (3 حروف على الأقل، بيتسجل في التقرير)
                    <input
                      autoFocus
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      maxLength={500}
                      placeholder="مثال: العميل مشي من غير دفع"
                      className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm font-normal text-foreground"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || reason.trim().length < 3}
                      onClick={() => {
                        onVoid(table, reason.trim());
                        setReasonFor(null);
                        setReason("");
                      }}
                      className="h-9 rounded-lg bg-red-700 px-4 text-xs font-bold text-white disabled:opacity-50"
                    >
                      تأكيد الإلغاء
                    </button>
                    <button
                      type="button"
                      onClick={() => { setReasonFor(null); setReason(""); }}
                      className="h-9 rounded-lg border px-4 text-xs font-bold"
                    >
                      رجوع
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onSettle(table)}
                    className="h-9 rounded-lg bg-emerald-700 px-4 text-xs font-bold text-white disabled:opacity-50"
                  >
                    حصّل
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => { setReasonFor(table.key); setReason(""); }}
                    className="h-9 rounded-lg border border-red-600 px-4 text-xs font-bold text-red-700 disabled:opacity-50 dark:text-red-300"
                  >
                    ألغي
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onCarry(table)}
                    className="h-9 rounded-lg border border-amber-600 px-4 text-xs font-bold text-amber-800 disabled:opacity-50 dark:text-amber-300"
                  >
                    هيفضل قاعد
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
