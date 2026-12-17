import { useEffect, useState } from "react";
import { Activity, BarChart3, BookOpenCheck, FileText, Receipt, RefreshCw, Tag } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

/** The admin RPCs, called without letting the generated argument types narrow the payloads. */
function rpcCall(name: string, args?: Record<string, unknown>) {
  return supabase.rpc(name as never, (args ?? {}) as never) as unknown as Promise<{
    data: unknown;
    error: { message: string } | null;
  }>;
}
import { CommercialExpenses } from "./commercial-expenses";
import { CommercialFeatures } from "./commercial-features";
import { CommercialInvoices } from "./commercial-invoices";
import { CommercialPromotions } from "./commercial-promotions";
import { CommercialReports } from "./commercial-reports";
import {
  EMPTY_SUMMARY, field,
  type BillingRecord, type Expense, type Feature, type FinancialSummary,
  type Plan, type Promotion, type SubscriptionOption, type Tenant,
} from "./commercial-types";

type Props = { ar: boolean; locale: string; money: (value: number) => string; tenants: Tenant[]; plans: Plan[]; onFeaturesChanged?: () => void };
type Section = "billing" | "expenses" | "promotions" | "reports" | "features";

/**
 * Every dirham the platform collects or spends lives here: invoices, expenses,
 * coupons, the monthly picture and the feature catalog. One home, four doors.
 */
export function CommercialControlCenter({ ar, locale, money, tenants, plans, onFeaturesChanged }: Props) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const [section, setSection] = useState<Section>("billing");
  const [billing, setBilling] = useState<BillingRecord[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [features, setFeatures] = useState<Feature[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionOption[]>([]);
  const [summary, setSummary] = useState<FinancialSummary | null>(null);
  const [reportPeriod, setReportPeriod] = useState("30");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load(period = reportPeriod) {
    setLoading(true);
    setError("");
    const now = new Date();
    const from = period === "all" ? undefined : new Date(now.getTime() - Number(period) * 86400000).toISOString();
    const [b, e, p, f, s, summaryResult] = await Promise.all([
      supabase.from("platform_billing_records").select("id,invoice_number,tenant_id,subscription_id,amount_egp,subtotal_egp,discount_amount_egp,promotion_id,status,payment_method,reference,description,period_start,period_end,due_at,paid_at,created_at,tenant:tenants(name)").order("created_at", { ascending: false }).limit(1000),
      supabase.from("platform_expenses").select("*").order("expense_date", { ascending: false }).limit(1000),
      supabase.from("platform_promotions").select("*").order("created_at", { ascending: false }).limit(500),
      supabase.from("platform_feature_catalog").select("*").order("sort_order").limit(500),
      supabase.from("subscriptions").select("id,tenant_id,custom_price_egp,current_period_start,current_period_end,plan_snapshot,plan:subscription_plans(name_ar)").order("created_at", { ascending: false }).limit(1000),
      rpcCall("platform_admin_financial_summary", { _from: from ?? null, _to: now.toISOString() }),
    ]);
    const first = b.error ?? e.error ?? p.error ?? f.error ?? s.error ?? summaryResult.error;
    if (first) setError(first.message);
    else {
      setBilling((b.data ?? []) as unknown as BillingRecord[]);
      setExpenses((e.data ?? []) as unknown as Expense[]);
      setPromotions((p.data ?? []) as unknown as Promotion[]);
      setFeatures((f.data ?? []) as unknown as Feature[]);
      setSubscriptions((s.data ?? []) as unknown as SubscriptionOption[]);
      setSummary((summaryResult.data ?? null) as unknown as FinancialSummary);
    }
    setLoading(false);
  }

  useEffect(() => { void load(); }, []);

  const totals = summary ?? EMPTY_SUMMARY;

  const metrics: Array<{ key: string; label: string; value: number; tone?: "good" | "bad" }> = [
    { key: "collected", label: tr("المتحصل فعليًا", "Collected"), value: totals.collected, tone: "good" },
    { key: "outstanding", label: tr("مستحقات معلقة", "Outstanding"), value: totals.outstanding },
    { key: "overdue", label: tr("متأخرات", "Overdue"), value: totals.overdue, tone: "bad" },
    { key: "refunded", label: tr("مرتجع", "Refunded"), value: totals.refunded },
    { key: "expenses", label: tr("مصروفات المنصة", "Platform expenses"), value: totals.expenses },
    { key: "net", label: tr("صافي الربح المسجل", "Recorded net profit"), value: totals.net_recorded, tone: totals.net_recorded < 0 ? "bad" : "good" },
  ];

  const sections: Array<{ id: Section; label: string; icon: typeof FileText }> = [
    { id: "billing", label: tr("الفواتير والتحصيل", "Invoices"), icon: FileText },
    { id: "expenses", label: tr("المصروفات", "Expenses"), icon: Receipt },
    { id: "promotions", label: tr("الكوبونات", "Coupons"), icon: Tag },
    { id: "reports", label: tr("التقارير المالية", "Financial reports"), icon: BarChart3 },
    { id: "features", label: tr("كتالوج الميزات", "Feature catalog"), icon: BookOpenCheck },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{tr("المركز التجاري والمالي", "Commercial & billing center")}</h2>
          <p className="text-sm text-muted-foreground">{tr("الفواتير والتحصيل والمصروفات والكوبونات والتقارير المالية وكتالوج الميزات في مكان واحد.", "Invoices, collections, expenses, coupons, financial reports and the feature catalog in one place.")}</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={reportPeriod} onChange={(e) => { setReportPeriod(e.target.value); void load(e.target.value); }} className={field}>
            <option value="30">{tr("آخر 30 يومًا", "Last 30 days")}</option>
            <option value="90">{tr("آخر 90 يومًا", "Last 90 days")}</option>
            <option value="365">{tr("آخر سنة", "Last year")}</option>
            <option value="all">{tr("كل الفترات", "All time")}</option>
          </select>
          <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? "me-2 size-4 animate-spin" : "me-2 size-4"} />{tr("تحديث", "Refresh")}</Button>
        </div>
      </div>

      {error && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {metrics.map((metric) => (
          <Card key={metric.key}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{metric.label}</p>
              <p className={`mt-2 text-xl font-bold tabular-nums ${metric.tone === "bad" ? "text-destructive" : metric.tone === "good" ? "text-emerald-600 dark:text-emerald-400" : ""}`}>
                {money(metric.value)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {sections.map((item) => {
          const Icon = item.icon;
          return (
            <Button key={item.id} variant={section === item.id ? "default" : "outline"} size="sm" onClick={() => setSection(item.id)}>
              <Icon className="me-2 size-4" />{item.label}
            </Button>
          );
        })}
      </div>

      {section === "billing" && (
        <CommercialInvoices
          ar={ar} locale={locale} money={money} tenants={tenants} subscriptions={subscriptions}
          records={billing} loading={loading} onChanged={() => load()}
        />
      )}
      {section === "expenses" && (
        <CommercialExpenses ar={ar} locale={locale} money={money} rows={expenses} loading={loading} onChanged={() => load()} />
      )}
      {section === "promotions" && (
        <CommercialPromotions ar={ar} locale={locale} money={money} plans={plans} rows={promotions} loading={loading} onChanged={() => load()} />
      )}
      {section === "reports" && (
        <CommercialReports ar={ar} locale={locale} money={money} billing={billing} expenses={expenses} subscriptions={subscriptions} />
      )}
      {section === "features" && (
        <CommercialFeatures ar={ar} rows={features} loading={loading} onChanged={async () => { await load(); onFeaturesChanged?.(); }} />
      )}

      <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-muted-foreground">
        <Activity className="me-1 inline size-3" />
        {tr("أرقام التحصيل هنا من السجلات المسجلة يدويًا على المنصة، مش تكامل مع بوابة دفع أو كشف بنكي.", "Collection figures come from records entered by hand on the platform, not a payment gateway or a bank statement.")}
      </div>
    </div>
  );
}
