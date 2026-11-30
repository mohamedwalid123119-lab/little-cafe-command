import { useEffect, useState, type ReactNode } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Building2, Clock3, Package, ShoppingBag, Users, Warehouse, XCircle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

type SupportTenant = {
  id: string;
  name: string;
  city: string | null;
  phone: string | null;
  status: string;
};
type SupportSession = {
  id: string;
  tenant_id: string;
  actor_id: string;
  reason: string;
  access_mode: string;
  expires_at: string;
  ended_at: string | null;
  tenant: SupportTenant | null;
};
type SupportSnapshot = {
  branches: { id: string; name: string; address: string | null; is_active: boolean }[];
  orders: { id: string; order_number: number; status: string; total: number; created_at: string; order_type: string }[];
  products: { id: string; name: string; is_active: boolean }[];
  ingredients: { id: string; name: string; is_active: boolean; reorder_level: number | null }[];
  members: { id: string; role: string; is_active: boolean }[];
  expenses: { id: string; description: string | null; amount: number; spent_at: string }[];
  purchases: { id: string; status: string; total_amount: number; created_at: string }[];
};

export const Route = createFileRoute("/_authenticated/support")({
  validateSearch: (search: Record<string, unknown>) => ({
    session: typeof search.session === "string" ? search.session : "",
  }),
  component: SupportView,
});

function dateLabel(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("ar-EG", {
    dateStyle: "medium", timeStyle: "short",
  }).format(date);
}
function money(value: number) {
  return new Intl.NumberFormat("ar-EG", { style: "currency", currency: "EGP", maximumFractionDigits: 0 }).format(value);
}

function SupportView() {
  const { user } = Route.useRouteContext();
  const { session } = Route.useSearch();
  const navigate = useNavigate();
  const [supportSession, setSupportSession] = useState<SupportSession | null>(null);
  const [snapshot, setSnapshot] = useState<SupportSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      setLoading(true);
      setError("");
      setSupportSession(null);
      setSnapshot(null);
      if (!session) {
        setError("معرّف جلسة الدعم غير موجود.");
        setLoading(false);
        return;
      }

      const sessionResult = await supabase
        .from("platform_support_sessions")
        .select("id, tenant_id, actor_id, reason, access_mode, expires_at, ended_at, tenant:tenants(id, name, city, phone, status)")
        .eq("id", session)
        .eq("actor_id", user.id)
        .maybeSingle();

      if (sessionResult.error || !sessionResult.data) {
        if (!cancelled) {
          setError(sessionResult.error?.message ?? "جلسة الدعم غير موجودة أو غير متاحة.");
          setLoading(false);
        }
        return;
      }

      const activeSession = sessionResult.data as unknown as SupportSession;
      if (activeSession.ended_at || new Date(activeSession.expires_at).getTime() <= Date.now()) {
        if (!cancelled) {
          setSupportSession(activeSession);
          setError("انتهت صلاحية جلسة الدعم. لا يمكن متابعة قراءة بيانات الكافيه.");
          setLoading(false);
        }
        return;
      }

      const tenantId = activeSession.tenant_id;
      expiryTimer = setTimeout(() => {
        if (!cancelled) {
          setSnapshot(null);
          setError("انتهت صلاحية جلسة الدعم. تم إخفاء بيانات الكافيه من شاشة الدعم.");
        }
      }, Math.max(0, new Date(activeSession.expires_at).getTime() - Date.now()));
      const [branches, orders, products, ingredients, members, expenses, purchases] = await Promise.all([
        supabase.from("branches").select("id, name, address, is_active").eq("tenant_id", tenantId).order("is_main", { ascending: false }),
        supabase.from("orders").select("id, order_number, status, total, created_at, order_type").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(20),
        supabase.from("products").select("id, name, is_active").eq("tenant_id", tenantId).order("name").limit(500),
        supabase.from("ingredients").select("id, name, is_active, reorder_level").eq("tenant_id", tenantId).order("name").limit(500),
        supabase.from("memberships").select("id, role, is_active").eq("tenant_id", tenantId).limit(500),
        supabase.from("expenses").select("id, description, amount, spent_at").eq("tenant_id", tenantId).order("spent_at", { ascending: false }).limit(20),
        supabase.from("purchases").select("id, status, total_amount, created_at").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(20),
      ]);
      const firstError = branches.error ?? orders.error ?? products.error ?? ingredients.error ?? members.error ?? expenses.error ?? purchases.error;
      if (!cancelled) {
        setSupportSession(activeSession);
        if (firstError) setError(firstError.message);
        else setSnapshot({
          branches: branches.data ?? [],
          orders: orders.data ?? [],
          products: products.data ?? [],
          ingredients: ingredients.data ?? [],
          members: members.data ?? [],
          expenses: expenses.data ?? [],
          purchases: purchases.data ?? [],
        });
        setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
      if (expiryTimer) clearTimeout(expiryTimer);
    };
  }, [session, user.id]);

  async function endSession() {
    if (!session) return;
    setEnding(true);
    const { error: endError } = await supabase.rpc("platform_admin_end_support_session", {
      _session_id: session,
      _reason: "closed_from_read_only_support_view",
    });
    setEnding(false);
    if (endError) setError(endError.message);
    else navigate({ to: "/admin" });
  }

  const tenant = supportSession?.tenant;
  const orderTotal = snapshot?.orders.reduce((sum, order) => sum + Number(order.total || 0), 0) ?? 0;
  const diagnostics = snapshot ? [
    {
      title: "وجود فرع نشط",
      ok: snapshot.branches.some((branch) => branch.is_active),
      detail: snapshot.branches.some((branch) => branch.is_active)
        ? "يوجد فرع واحد نشط على الأقل."
        : "لا يوجد أي فرع نشط؛ راجع إعدادات الفروع.",
    },
    {
      title: "وجود منتجات نشطة",
      ok: snapshot.products.some((product) => product.is_active),
      detail: snapshot.products.some((product) => product.is_active)
        ? "قائمة المنتجات تحتوي على منتجات نشطة."
        : "لا توجد منتجات نشطة؛ قد تتعطل عمليات البيع.",
    },
    {
      title: "وجود عضو فريق نشط",
      ok: snapshot.members.some((member) => member.is_active),
      detail: snapshot.members.some((member) => member.is_active)
        ? "يوجد مستخدم نشط واحد على الأقل."
        : "لا يوجد أعضاء فريق نشطون في هذا الكافيه.",
    },
    {
      title: "وجود حركة طلبات حديثة",
      ok: snapshot.orders.length > 0,
      detail: snapshot.orders.length > 0
        ? `تم العثور على ${snapshot.orders.length} طلبًا ضمن أحدث 20 طلبًا.`
        : "لم يتم العثور على طلبات ضمن أحدث 20 طلبًا؛ تحقق مما إذا كان الكافيه بدأ التشغيل.",
      informational: true,
    },
  ] : [];
  const diagnosticIssues = diagnostics.filter((item) => !item.ok && !item.informational).length;

  return (
    <main className="min-h-screen bg-background p-3 text-foreground sm:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-amber-500/15 p-2 text-amber-600"><AlertTriangle className="size-5" /></div>
            <div>
              <p className="font-bold text-amber-700 dark:text-amber-300">جلسة دعم إدارية — قراءة فقط</p>
              <p className="mt-1 text-xs text-muted-foreground">لا يمكن تعديل أو حذف بيانات الكافيه من هذه الجلسة. تنتهي الصلاحية تلقائيًا حسب المدة المحددة.</p>
            </div>
          </div>
          <Button variant="outline" onClick={() => void endSession()} disabled={ending || !supportSession || !!supportSession.ended_at}>
            <XCircle className="me-2 size-4" />{ending ? "جارٍ إنهاء الجلسة..." : "إنهاء جلسة الدعم"}
          </Button>
        </div>

        {error && <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{error}</div>}
        {loading && <div className="py-16 text-center text-sm text-muted-foreground">جارٍ تحميل بيانات جلسة الدعم...</div>}

        {!loading && tenant && supportSession && (
          <>
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold tracking-widest text-amber-600">CAFE OS · SUPPORT CONSOLE</p>
                <h1 className="mt-1 text-2xl font-bold">{tenant.name}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{tenant.city || "مدينة غير محددة"} · {tenant.phone || "لا يوجد هاتف"}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{tenant.status}</Badge>
                <Badge variant="secondary"><Clock3 className="me-1 size-3" />تنتهي: {dateLabel(supportSession.expires_at)}</Badge>
              </div>
            </header>

            <Card>
              <CardHeader><CardTitle>سبب جلسة الدعم</CardTitle><CardDescription>مسجل في سجل الإدارة الداخلي</CardDescription></CardHeader>
              <CardContent className="text-sm">{supportSession.reason}</CardContent>
            </Card>

            {snapshot && (
              <>
                <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Summary icon={<Building2 />} label="الفروع" value={snapshot.branches.length} />
                  <Summary icon={<ShoppingBag />} label="الطلبات المعروضة" value={snapshot.orders.length} note={"قيمة الطلبات المعروضة: " + money(orderTotal)} />
                  <Summary icon={<Package />} label="المنتجات" value={snapshot.products.length} />
                  <Summary icon={<Users />} label="أعضاء الفريق" value={snapshot.members.length} />
                </section>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <AlertTriangle className="size-4" />فحص تشغيلي أولي
                    </CardTitle>
                    <CardDescription>
                      فحوص مبنية على البيانات المقروءة من الكافيه. هذه المرحلة تشخيصية فقط ولا تنفذ أي تعديل.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="mb-3 flex items-center justify-between rounded-lg border p-3">
                      <span className="text-sm font-medium">الملاحظات التي تحتاج مراجعة</span>
                      <Badge variant={diagnosticIssues > 0 ? "destructive" : "default"}>{diagnosticIssues}</Badge>
                    </div>
                    {diagnostics.map((item) => (
                      <div key={item.title} className="flex items-start gap-3 rounded-lg border p-3">
                        <span className={item.ok ? "text-emerald-600" : item.informational ? "text-muted-foreground" : "text-destructive"}>
                          {item.ok ? "✓" : item.informational ? "i" : "!"}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold">{item.title}</p>
                          <p className="mt-1 text-xs text-muted-foreground">{item.detail}</p>
                        </div>
                        <Badge className="ms-auto shrink-0" variant={item.ok ? "secondary" : item.informational ? "outline" : "destructive"}>
                          {item.ok ? "سليم" : item.informational ? "معلومة" : "مراجعة"}
                        </Badge>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <section className="grid gap-4 xl:grid-cols-2">
                  <Card>
                    <CardHeader><CardTitle className="flex items-center gap-2"><Building2 className="size-4" />الفروع</CardTitle></CardHeader>
                    <CardContent className="space-y-2">
                      {snapshot.branches.length ? snapshot.branches.map(branch => <div key={branch.id} className="flex items-center justify-between gap-3 rounded-lg border p-3"><div><p className="font-medium">{branch.name}</p><p className="text-xs text-muted-foreground">{branch.address || "لا يوجد عنوان"}</p></div><Badge variant={branch.is_active ? "default" : "secondary"}>{branch.is_active ? "نشط" : "متوقف"}</Badge></div>) : <Empty text="لا توجد فروع." />}
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle className="flex items-center gap-2"><Warehouse className="size-4" />المخزون</CardTitle></CardHeader>
                    <CardContent className="space-y-2">
                      {snapshot.ingredients.slice(0, 12).map(item => <div key={item.id} className="flex items-center justify-between gap-3 border-b py-2 last:border-0"><span className="text-sm">{item.name}</span><Badge variant={item.is_active ? "secondary" : "outline"}>{item.is_active ? "نشط" : "مؤرشف"}</Badge></div>)}
                      {!snapshot.ingredients.length && <Empty text="لا توجد مكونات مسجلة." />}
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle>أحدث الطلبات</CardTitle><CardDescription>قراءة فقط — لا توجد أدوات لتعديل الطلبات</CardDescription></CardHeader>
                    <CardContent className="space-y-2">
                      {snapshot.orders.map(order => <div key={order.id} className="flex items-center justify-between gap-3 border-b py-2 last:border-0"><div><p className="text-sm font-medium">طلب #{order.order_number}</p><p className="text-xs text-muted-foreground">{dateLabel(order.created_at)} · {order.order_type}</p></div><div className="text-end"><p className="text-sm font-semibold">{money(Number(order.total))}</p><p className="text-xs text-muted-foreground">{order.status}</p></div></div>)}
                      {!snapshot.orders.length && <Empty text="لا توجد طلبات." />}
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle>المنتجات والمصروفات والمشتريات</CardTitle></CardHeader>
                    <CardContent className="grid gap-3 sm:grid-cols-2">
                      <div><p className="mb-2 text-xs text-muted-foreground">المنتجات النشطة</p><p className="text-2xl font-bold">{snapshot.products.filter(p=>p.is_active).length}</p></div>
                      <div><p className="mb-2 text-xs text-muted-foreground">المصروفات المعروضة</p><p className="text-2xl font-bold">{snapshot.expenses.length}</p></div>
                      <div><p className="mb-2 text-xs text-muted-foreground">المشتريات المعروضة</p><p className="text-2xl font-bold">{snapshot.purchases.length}</p></div>
                      <div><p className="mb-2 text-xs text-muted-foreground">أعضاء نشطون</p><p className="text-2xl font-bold">{snapshot.members.filter(m=>m.is_active).length}</p></div>
                    </CardContent>
                  </Card>
                </section>
              </>
            )}
          </>
        )}
        <div className="flex justify-start"><Button variant="ghost" onClick={() => navigate({to:"/admin"})}><ArrowLeft className="me-2 size-4" />العودة إلى مركز الإدارة</Button></div>
      </div>
    </main>
  );
}

function Summary({ icon, label, value, note }: { icon: ReactNode; label: string; value: number; note?: string }) {
  return <Card><CardContent className="flex items-start justify-between gap-3 p-4"><div><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-3xl font-bold tabular-nums">{value}</p>{note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}</div><div className="rounded-xl bg-amber-500/10 p-3 text-amber-600">{icon}</div></CardContent></Card>;
}
function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{text}</div>;
}
