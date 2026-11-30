import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowUpRight,
  Building2,
  CalendarClock,
  CreditCard,
  LayoutDashboard,
  RefreshCw,
  ShieldAlert,
  Store,
  Users,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";

type Tenant = {
  id: string;
  name: string;
  phone: string | null;
  city: string | null;
  status: string;
  created_at: string;
};

type Subscription = {
  id: string;
  tenant_id: string;
  status: string;
  trial_ends_at: string | null;
  current_period_end: string | null;
  tenant: { name: string } | null;
  plan: { name_ar: string; price_monthly_egp: number } | null;
};

type Plan = {
  id: string;
  name_ar: string;
  price_monthly_egp: number;
  is_active: boolean;
};

type AuditEntry = {
  id: string;
  action: string;
  summary: string | null;
  created_at: string;
};

export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: async ({ context }) => {
    const { data, error } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.user.id);

    if (error) throw error;
    return {
      isPlatformAdmin: data.some((item) => item.role === "platform_admin"),
    };
  },
  component: PlatformAdminPage,
});

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("ar-EG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    trial: "تجريبي",
    active: "نشط",
    suspended: "موقوف",
    cancelled: "ملغي",
    trialing: "فترة تجريبية",
    past_due: "متأخر",
    expired: "منتهي",
  };
  return labels[status] ?? status;
}

function statusVariant(status: string) {
  if (status === "active" || status === "trial" || status === "trialing") return "default" as const;
  if (status === "past_due" || status === "suspended" || status === "expired") return "destructive" as const;
  return "secondary" as const;
}

function PlatformAdminPage() {
  const { isPlatformAdmin, user } = Route.useRouteContext();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [activity, setActivity] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  async function loadDashboard() {
    setLoading(true);
    setErrorMessage("");

    const [tenantResult, subscriptionResult, planResult, auditResult] = await Promise.all([
      supabase
        .from("tenants")
        .select("id, name, phone, city, status, created_at")
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("subscriptions")
        .select("id, tenant_id, status, trial_ends_at, current_period_end, tenant:tenants(name), plan:subscription_plans(name_ar, price_monthly_egp)")
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("subscription_plans")
        .select("id, name_ar, price_monthly_egp, is_active")
        .order("sort_order"),
      supabase
        .from("audit_logs")
        .select("id, action, summary, created_at")
        .is("tenant_id", null)
        .order("created_at", { ascending: false })
        .limit(8),
    ]);

    const firstError = tenantResult.error ?? subscriptionResult.error ?? planResult.error ?? auditResult.error;
    if (firstError) {
      setErrorMessage(firstError.message);
    } else {
      setTenants((tenantResult.data ?? []) as Tenant[]);
      setSubscriptions((subscriptionResult.data ?? []) as Subscription[]);
      setPlans((planResult.data ?? []) as Plan[]);
      setActivity((auditResult.data ?? []) as AuditEntry[]);
    }
    setLoading(false);
  }

  useEffect(() => {
    if (isPlatformAdmin) void loadDashboard();
    else setLoading(false);
  }, [isPlatformAdmin]);

  const metrics = useMemo(() => ({
    total: tenants.length,
    active: tenants.filter((tenant) => tenant.status === "active").length,
    trials: subscriptions.filter((item) => item.status === "trialing").length,
    attention: subscriptions.filter((item) => ["past_due", "suspended", "expired"].includes(item.status)).length,
  }), [tenants, subscriptions]);

  if (!isPlatformAdmin) {
    return (
      <main dir="rtl" className="min-h-screen bg-background p-6">
        <div className="mx-auto max-w-xl">
          <Card>
            <CardHeader className="items-center text-center">
              <ShieldAlert className="mb-2 size-10 text-destructive" />
              <CardTitle>غير مصرح بالدخول</CardTitle>
              <CardDescription>هذه الصفحة مخصصة لإدارة منصة CAFE OS فقط.</CardDescription>
            </CardHeader>
            <CardContent className="text-center">
              <Button asChild><Link to="/app">العودة إلى لوحة الكافيه</Link></Button>
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  return (
    <main dir="rtl" className="min-h-screen bg-background p-4 text-foreground md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
              <ShieldAlert className="size-4" />
              مساحة الإدارة المركزية
            </div>
            <h1 className="text-2xl font-bold md:text-3xl">لوحة مالك المنصة</h1>
            <p className="mt-1 text-sm text-muted-foreground">إدارة ومراقبة حسابات الكافيهات والاشتراكات على CAFE OS.</p>
          </div>
          <Button variant="outline" onClick={() => void loadDashboard()} disabled={loading}>
            <RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />
            تحديث البيانات
          </Button>
        </header>

        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard title="إجمالي الكافيهات" value={metrics.total} icon={<Store className="size-5" />} hint="الحسابات المسجلة على المنصة" />
          <MetricCard title="الكافيهات النشطة" value={metrics.active} icon={<Building2 className="size-5" />} hint="حالة الحساب نشط" />
          <MetricCard title="الفترات التجريبية" value={metrics.trials} icon={<CalendarClock className="size-5" />} hint="اشتراكات في الفترة التجريبية" />
          <MetricCard title="تحتاج متابعة" value={metrics.attention} icon={<Activity className="size-5" />} hint="متأخرة أو موقوفة أو منتهية" />
        </section>

        {errorMessage && (
          <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
            تعذر تحميل بعض بيانات المنصة: {errorMessage}
          </div>
        )}

        <section className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Building2 className="size-5" /> الكافيهات المسجلة</CardTitle>
              <CardDescription>آخر 100 حساب تم إنشاؤه على المنصة.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>الكافيه</TableHead>
                    <TableHead>المدينة</TableHead>
                    <TableHead>الحالة</TableHead>
                    <TableHead>تاريخ التسجيل</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">جارٍ تحميل البيانات...</TableCell></TableRow>
                  ) : tenants.length === 0 ? (
                    <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">لا توجد حسابات حتى الآن.</TableCell></TableRow>
                  ) : tenants.map((tenant) => (
                    <TableRow key={tenant.id}>
                      <TableCell>
                        <div className="font-medium">{tenant.name}</div>
                        <div className="text-xs text-muted-foreground">{tenant.phone || "بدون رقم هاتف"}</div>
                      </TableCell>
                      <TableCell>{tenant.city || "—"}</TableCell>
                      <TableCell><Badge variant={statusVariant(tenant.status)}>{statusLabel(tenant.status)}</Badge></TableCell>
                      <TableCell className="whitespace-nowrap">{formatDate(tenant.created_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><CreditCard className="size-5" /> باقات الاشتراك</CardTitle>
              <CardDescription>الباقات المعرفة في النظام وحالتها.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {loading ? <p className="text-sm text-muted-foreground">جارٍ تحميل الباقات...</p> : plans.length === 0 ? <p className="text-sm text-muted-foreground">لا توجد باقات معرفة.</p> : plans.map((plan) => (
                <div key={plan.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <div>
                    <div className="font-medium">{plan.name_ar}</div>
                    <div className="text-sm text-muted-foreground">{Number(plan.price_monthly_egp).toLocaleString("ar-EG")} ج.م / شهر</div>
                  </div>
                  <Badge variant={plan.is_active ? "default" : "secondary"}>{plan.is_active ? "متاحة" : "مخفية"}</Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        </section>

        <section className="grid gap-4 xl:grid-cols-2">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Users className="size-5" /> حالة الاشتراكات</CardTitle>
              <CardDescription>متابعة آخر الاشتراكات وحالتها الحالية.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>الكافيه</TableHead><TableHead>الباقة</TableHead><TableHead>الحالة</TableHead><TableHead>تنتهي في</TableHead></TableRow></TableHeader>
                <TableBody>
                  {loading ? <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">جارٍ التحميل...</TableCell></TableRow> : subscriptions.length === 0 ? <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">لا توجد اشتراكات.</TableCell></TableRow> : subscriptions.slice(0, 8).map((subscription) => (
                    <TableRow key={subscription.id}>
                      <TableCell className="font-medium">{subscription.tenant?.name ?? "كافيه غير معروف"}</TableCell>
                      <TableCell>{subscription.plan?.name_ar ?? "—"}</TableCell>
                      <TableCell><Badge variant={statusVariant(subscription.status)}>{statusLabel(subscription.status)}</Badge></TableCell>
                      <TableCell className="whitespace-nowrap">{formatDate(subscription.current_period_end ?? subscription.trial_ends_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Activity className="size-5" /> سجل نشاط المنصة</CardTitle>
              <CardDescription>آخر الأحداث المسجلة على مستوى المنصة.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {loading ? <p className="text-sm text-muted-foreground">جارٍ التحميل...</p> : activity.length === 0 ? <p className="text-sm text-muted-foreground">لا توجد أحداث عامة مسجلة حتى الآن.</p> : activity.map((entry) => (
                <div key={entry.id} className="flex items-start justify-between gap-3 border-b pb-3 last:border-0">
                  <div className="min-w-0">
                    <div className="font-medium">{entry.summary || entry.action}</div>
                    <div className="text-xs text-muted-foreground">{entry.action}</div>
                  </div>
                  <time className="shrink-0 text-xs text-muted-foreground">{formatDate(entry.created_at)}</time>
                </div>
              ))}
            </CardContent>
          </Card>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          <span>تم تسجيل الدخول بالحساب: {user.email ?? "—"}</span>
          <span className="flex items-center gap-1"><ShieldAlert className="size-4" /> صلاحيات المالك محمية من قاعدة البيانات</span>
        </footer>
      </div>
    </main>
  );
}

function MetricCard({ title, value, icon, hint }: { title: string; value: number; icon: React.ReactNode; hint: string }) {
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3 p-5">
        <div>
          <p className="text-sm text-muted-foreground">{title}</p>
          <p className="mt-2 text-3xl font-bold tabular-nums">{value.toLocaleString("ar-EG")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        </div>
        <div className="rounded-lg bg-primary/10 p-3 text-primary">{icon}</div>
      </CardContent>
    </Card>
  );
}
