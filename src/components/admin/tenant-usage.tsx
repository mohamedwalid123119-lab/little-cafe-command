import { useEffect, useState } from "react";
import { Activity } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

const rpcCall = (name: string, args?: Record<string, unknown>) =>
  supabase.rpc(name as never, (args ?? {}) as never) as unknown as Promise<{ data: unknown; error: { message: string } | null }>;

type Usage = {
  last_order_at: string | null;
  orders_7d: number;
  orders_30d: number;
  sales_30d: number;
  last_shift_at: string | null;
  shifts_30d: number;
  staff_total: number;
  last_owner_sign_in: string | null;
  daily: Array<{ day: string; orders: number; sales: number }>;
};

/** What this cafe is really doing, without opening a support session. */
export function TenantUsage({ ar, locale, money, tenantId }: {
  ar: boolean;
  locale: string;
  money: (value: number) => string;
  tenantId: string;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    void rpcCall("platform_admin_tenant_usage", { _tenant_id: tenantId }).then(({ data, error: err }) => {
      if (!alive) return;
      if (err) setError(err.message);
      else setUsage((data ?? null) as Usage | null);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [tenantId]);

  const day = (value: string | null) => (value ? new Date(value).toLocaleDateString(locale) : "—");
  const peak = Math.max(1, ...(usage?.daily ?? []).map((row) => row.orders));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Activity className="size-4" />{tr("استخدام الكافيه", "Cafe usage")}</CardTitle>
        <CardDescription>{tr("آخر ٣٠ يوم من التشغيل الفعلي: أوردرات وورديات ودخول المالك.", "The last 30 days of real use: orders, shifts and the owner's own sign-in.")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {loading && <p className="text-sm text-muted-foreground">{tr("جارٍ التحميل...", "Loading...")}</p>}
        {usage && !loading && (
          <>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{tr("آخر أوردر", "Last order")}</p><p className="mt-1 text-sm font-semibold">{day(usage.last_order_at)}</p></div>
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{tr("أوردرات ٣٠ يوم", "Orders, 30 days")}</p><p className="mt-1 text-sm font-semibold">{usage.orders_30d} <span className="text-xs font-normal text-muted-foreground">({usage.orders_7d} {tr("آخر ٧", "last 7")})</span></p></div>
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{tr("مبيعات ٣٠ يوم", "Sales, 30 days")}</p><p className="mt-1 text-sm font-semibold">{money(Number(usage.sales_30d))}</p></div>
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{tr("ورديات ٣٠ يوم", "Shifts, 30 days")}</p><p className="mt-1 text-sm font-semibold">{usage.shifts_30d} <span className="text-xs font-normal text-muted-foreground">({tr("آخر قفل", "last close")} {day(usage.last_shift_at)})</span></p></div>
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{tr("آخر دخول للمالك", "Owner's last sign-in")}</p><p className="mt-1 text-sm font-semibold">{day(usage.last_owner_sign_in)}</p></div>
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{tr("حسابات نشطة", "Active accounts")}</p><p className="mt-1 text-sm font-semibold">{usage.staff_total}</p></div>
              <div className="rounded-xl bg-muted/50 p-3 sm:col-span-2">
                <p className="text-xs text-muted-foreground">{tr("الحالة", "State")}</p>
                <p className="mt-1">
                  {usage.orders_30d === 0
                    ? <Badge variant="destructive">{tr("متوقف عن الاستخدام", "Not using it")}</Badge>
                    : usage.orders_7d === 0
                      ? <Badge variant="secondary">{tr("خفيف", "Quiet")}</Badge>
                      : <Badge>{tr("شغال", "Active")}</Badge>}
                </p>
              </div>
            </div>
            <div>
              <p className="mb-2 text-xs text-muted-foreground">{tr("الأوردرات يوم بيوم (٣٠ يوم)", "Orders day by day (30 days)")}</p>
              <div className="flex h-16 items-end gap-1">
                {(usage.daily.length ? usage.daily : [{ day: "", orders: 0, sales: 0 }]).map((row, index) => (
                  <div
                    key={`${row.day}-${index}`}
                    title={`${row.day}: ${row.orders}`}
                    className="flex-1 rounded-t bg-amber-500/70"
                    style={{ height: `${Math.max(4, Math.round((row.orders / peak) * 64))}px` }}
                  />
                ))}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
