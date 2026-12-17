import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { csvDownload } from "@/lib/csv";
import { monthKey, recentMonths, type BillingRecord, type Expense, type SubscriptionOption } from "./commercial-types";

type Row = { key: string; collected: number; expenses: number; net: number; invoices: number };

function monthlyValue(sub: SubscriptionOption): number {
  const snapshot = sub.plan_snapshot ?? {};
  const price = Number(sub.custom_price_egp ?? snapshot["price_egp"] ?? 0);
  const days = Number(snapshot["billing_period_days"] ?? 30) || 30;
  if (!price) return 0;
  return Math.round((price * 30 / days) * 100) / 100;
}

/**
 * The money over time: what came in, what went out and what stayed, month by month,
 * plus the recurring revenue the platform can count on.
 */
export function CommercialReports({ ar, locale, money, billing, expenses, subscriptions }: {
  ar: boolean;
  locale: string;
  money: (value: number) => string;
  billing: BillingRecord[];
  expenses: Expense[];
  subscriptions: SubscriptionOption[];
}) {
  const tr = (a: string, e: string) => (ar ? a : e);

  const rows = useMemo<Row[]>(() => {
    const months = recentMonths(12);
    const byMonth = new Map<string, Row>();
    for (const key of months) byMonth.set(key, { key, collected: 0, expenses: 0, net: 0, invoices: 0 });
    for (const record of billing) {
      if (record.status !== "paid") continue;
      const key = monthKey(record.paid_at ?? record.created_at);
      const row = key ? byMonth.get(key) : undefined;
      if (!row) continue;
      row.collected += Number(record.amount_egp || 0);
      row.invoices += 1;
    }
    for (const expense of expenses) {
      const key = monthKey(`${expense.expense_date}T12:00:00`);
      const row = key ? byMonth.get(key) : undefined;
      if (!row) continue;
      row.expenses += Number(expense.amount_egp || 0);
    }
    return [...byMonth.values()].map((row) => ({
      ...row,
      collected: Math.round(row.collected * 100) / 100,
      expenses: Math.round(row.expenses * 100) / 100,
      net: Math.round((row.collected - row.expenses) * 100) / 100,
    }));
  }, [billing, expenses]);

  const mrr = useMemo(
    () => Math.round(subscriptions.reduce((sum, sub) => sum + monthlyValue(sub), 0) * 100) / 100,
    [subscriptions],
  );

  const totals = rows.reduce((acc, row) => ({
    collected: acc.collected + row.collected,
    expenses: acc.expenses + row.expenses,
    net: acc.net + row.net,
    invoices: acc.invoices + row.invoices,
  }), { collected: 0, expenses: 0, net: 0, invoices: 0 });

  const peak = Math.max(1, ...rows.map((row) => Math.max(row.collected, row.expenses)));

  const label = (key: string) => {
    const [year, month] = key.split("-").map(Number) as [number, number];
    return new Date(year, month - 1, 1).toLocaleDateString(locale, { month: "short", year: "2-digit" });
  };

  function exportCsv() {
    csvDownload(
      `platform-financials-${new Date().toISOString().slice(0, 10)}.csv`,
      [tr("الشهر", "Month"), tr("المتحصل", "Collected"), tr("المصروفات", "Expenses"), tr("الصافي", "Net"), tr("عدد الفواتير", "Invoices")],
      rows.map((row) => [label(row.key), row.collected, row.expenses, row.net, row.invoices]),
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{tr("الإيراد المتكرر الشهري", "Monthly recurring revenue")}</p><p className="mt-2 text-2xl font-bold">{money(mrr)}</p><p className="mt-1 text-xs text-muted-foreground">{tr("من الاشتراكات القائمة على سعر الشهر", "From live subscriptions, normalised to a month")}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{tr("متحصل آخر ١٢ شهر", "Collected, last 12 months")}</p><p className="mt-2 text-2xl font-bold">{money(totals.collected)}</p><p className="mt-1 text-xs text-muted-foreground">{totals.invoices} {tr("فاتورة مدفوعة", "paid invoices")}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{tr("مصروفات آخر ١٢ شهر", "Expenses, last 12 months")}</p><p className="mt-2 text-2xl font-bold">{money(totals.expenses)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{tr("صافي آخر ١٢ شهر", "Net, last 12 months")}</p><p className={`mt-2 text-2xl font-bold ${totals.net < 0 ? "text-destructive" : "text-emerald-600 dark:text-emerald-400"}`}>{money(totals.net)}</p></CardContent></Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div>
            <CardTitle>{tr("اتجاه الإيرادات والمصروفات", "Revenue and expense trend")}</CardTitle>
            <CardDescription>{tr("آخر ١٢ شهر. المتحصل بالأخضر والمصروفات بالرمادي.", "The last 12 months. Collected in green, expenses in grey.")}</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={exportCsv}>{tr("تصدير CSV", "Export CSV")}</Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {rows.map((row) => (
            <div key={row.key} className="grid grid-cols-[64px_1fr_auto] items-center gap-3 text-sm">
              <span className="text-xs text-muted-foreground">{label(row.key)}</span>
              <div className="space-y-1">
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.round((row.collected / peak) * 100)}%` }} />
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-amber-500/70" style={{ width: `${Math.round((row.expenses / peak) * 100)}%` }} />
                </div>
              </div>
              <div className="text-end tabular-nums">
                <p className="font-semibold">{money(row.collected)}</p>
                <p className={`text-xs ${row.net < 0 ? "text-destructive" : "text-muted-foreground"}`}>{money(row.net)}</p>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
