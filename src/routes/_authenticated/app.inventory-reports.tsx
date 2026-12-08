import { useMemo, useState } from "react";
import { Money } from "@/components/money";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";

import { ModulePage } from "@/components/module-page";
import { q } from "@/lib/queries";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/app/inventory-reports")({
  head: () => ({ meta: [{ title: "تقارير المخزون — CAFE OS" }] }),
  component: Page,
});

type Tab = "movements" | "valuation" | "low" | "waste" | "stocktakes";

function csvDownload(filename: string, rows: Array<Array<string | number>>) {
  const csv = rows.map((row) => row.map((value) => {
    const text = String(value ?? "");
    return `"${text.replace(/"/g, '""')}"`;
  }).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function localDateInput() {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

function Page() {
  const { user } = Route.useRouteContext();
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const membership = memberships[0];

  if (!membership) {
    return <ModulePage module="inventory">لا يوجد كافيه مرتبط بحسابك.</ModulePage>;
  }

  return (
    <Reports tenantId={membership.tenant_id} preferredBranch={membership.branch_id} />
  );
}

function Reports({ tenantId, preferredBranch }: { tenantId: string; preferredBranch: string | null }) {
  const { data: tenant } = useSuspenseQuery(q.tenant(tenantId));
  const { data: ingredients = [] } = useQuery({ ...q.ingredients(tenantId), enabled: Boolean(tenantId) });
  const { data: branches = [] } = useQuery({ ...q.branches(tenantId), enabled: Boolean(tenantId) });
  const { data: members = [] } = useQuery({ ...q.members(tenantId), enabled: Boolean(tenantId) });
  const [tab, setTab] = useState<Tab>("movements");
  const [branch, setBranch] = useState(preferredBranch ?? "all");
  const [from, setFrom] = useState(() => localDateInput());
  const [to, setTo] = useState(() => localDateInput());
  const [search, setSearch] = useState("");
  const currency = tenant.currency || "EGP";
  const locale = "ar-EG";
  const money = (value: number) => <Money value={Number(value || 0)} currency={currency} locale={locale} />;
  const unitCost = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 8, minimumFractionDigits: 0 }).format(value || 0);
  const displayUnit = (unit?: string | null) => ({ g: "جم", ml: "مللي", pcs: "قطعة" }[unit ?? ""] ?? unit ?? "");
  const number = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value || 0);
  const dateStart = new Date(`${from}T00:00:00`).toISOString();
  const dateEnd = new Date(`${to}T23:59:59.999`).toISOString();

  const { data: movements = [], isLoading: movementsLoading, error: movementsError } = useQuery({
    queryKey: ["inventory-report-movements", tenantId, branch, from, to],
    enabled: Boolean(tenantId && from && to && from <= to),
    queryFn: async () => {
      let request = (supabase as any).from("inventory_movements")
        .select("id, movement_type, quantity, unit_cost, reference_id, notes, created_at, created_by, ingredient:ingredients(name, base_unit), branch:branches(name)")
        .eq("tenant_id", tenantId)
        .gte("created_at", dateStart)
        .lte("created_at", dateEnd)
        .order("created_at", { ascending: false })
        .limit(500);
      if (branch !== "all") request = request.eq("branch_id", branch);
      const { data, error } = await request;
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: layers = [], isLoading: layersLoading, error: layersError } = useQuery({
    queryKey: ["inventory-report-layers", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const all: any[] = [];
      let offset = 0;
      while (true) {
        const { data, error } = await (supabase as any).from("inventory_cost_layers")
          .select("id, ingredient_id, remaining_quantity, unit_cost, received_at, ingredient:ingredients(name, base_unit)")
          .eq("tenant_id", tenantId)
          .gt("remaining_quantity", 0)
          .order("received_at", { ascending: true })
          .range(offset, offset + 999);
        if (error) throw error;
        const page = data ?? [];
        all.push(...page);
        if (page.length < 1000) break;
        offset += 1000;
      }
      return all;
    },
  });

  const { data: stockRows = [], isLoading: stockLoading, error: stockError } = useQuery({
    queryKey: ["inventory-report-stock", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const { data, error } = await supabase.from("v_ingredient_stock")
        .select("ingredient_id, quantity")
        .eq("tenant_id", tenantId);
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: waste = [], isLoading: wasteLoading, error: wasteError } = useQuery({
    queryKey: ["inventory-report-waste", tenantId, branch, from, to],
    enabled: Boolean(tenantId && from && to && from <= to),
    queryFn: async () => {
      let request = (supabase as any).from("inventory_adjustment_requests")
        .select("id, request_type, quantity, unit_cost, reason, status, created_at, reviewed_at, review_notes, ingredient:ingredients(name, base_unit), branch:branches(name)")
        .eq("tenant_id", tenantId)
        .gte("created_at", dateStart)
        .lte("created_at", dateEnd)
        .order("created_at", { ascending: false })
        .limit(500);
      if (branch !== "all") request = request.eq("branch_id", branch);
      const { data, error } = await request;
      if (error) throw error;

      const requests = data ?? [];
      const requestIds = requests.map((row: any) => row.id);
      if (requestIds.length === 0) return [];

      // Approved waste is costed by the FIFO movement actually posted to stock,
      // not by the request-time estimate captured before approval.
      const { data: postedMovements, error: movementError } = await (supabase as any)
        .from("inventory_movements")
        .select("reference_id, unit_cost")
        .eq("tenant_id", tenantId)
        .eq("movement_type", "waste")
        .in("reference_id", requestIds);
      if (movementError) throw movementError;

      const actualCostByRequest = new Map(
        (postedMovements ?? []).map((movement: any) => [movement.reference_id, Number(movement.unit_cost)]),
      );
      return requests.map((row: any) => ({
        ...row,
        actual_unit_cost: actualCostByRequest.get(row.id) ?? null,
      }));
    },
  });

  const { data: stocktakes = [], isLoading: stocktakesLoading, error: stocktakesError } = useQuery({
    queryKey: ["inventory-report-stocktakes", tenantId, branch, from, to],
    enabled: Boolean(tenantId && from && to && from <= to),
    queryFn: async () => {
      let request = (supabase as any).from("inventory_stocktakes")
        .select("id, status, notes, created_at, submitted_at, reviewed_at, review_notes, branch:branches(name), items:inventory_stocktake_items(id, expected_quantity, counted_quantity, variance, ingredient:ingredients(name, base_unit))")
        .eq("tenant_id", tenantId)
        .gte("created_at", dateStart)
        .lte("created_at", dateEnd)
        .order("created_at", { ascending: false })
        .limit(100);
      if (branch !== "all") request = request.eq("branch_id", branch);
      const { data, error } = await request;
      if (error) throw error;
      return data ?? [];
    },
  });

  const creatorNames = useMemo(() => new Map((members as any[]).map((member) => [member.user_id, member.profile?.full_name?.trim() || member.profile?.phone || "مستخدم غير معروف"])), [members]);

  const stockMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of stockRows as any[]) if (!map.has(row.ingredient_id)) map.set(row.ingredient_id, Number(row.quantity || 0));
    return map;
  }, [stockRows]);

  const valuation = useMemo(() => {
    const byIngredient = new Map<string, { name: string; unit: string; quantity: number; value: number; batches: number }>();
    for (const layer of layers as any[]) {
      const id = layer.ingredient_id;
      const current = byIngredient.get(id) ?? {
        name: layer.ingredient?.name ?? "صنف غير معروف",
        unit: displayUnit(layer.ingredient?.base_unit),
        quantity: 0,
        value: 0,
        batches: 0,
      };
      const qty = Number(layer.remaining_quantity || 0);
      current.quantity += qty;
      current.value += qty * Number(layer.unit_cost || 0);
      current.batches += 1;
      byIngredient.set(id, current);
    }
    return Array.from(byIngredient.entries()).map(([id, item]) => ({ id, ...item }));
  }, [layers]);

  const lowStock = useMemo(() => ingredients.filter((item: any) => {
    if (!item.is_active || item.reorder_level == null) return false;
    return (stockMap.get(item.id) ?? 0) <= Number(item.reorder_level);
  }).map((item: any) => ({ ...item, balance: stockMap.get(item.id) ?? 0 })), [ingredients, stockMap]);

  const totalStockValue = valuation.reduce((sum, item) => sum + item.value, 0);
  const totalWasteValue = (waste as any[]).filter((item) => item.status === "approved" && item.actual_unit_cost != null)
    .reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.actual_unit_cost), 0);

  const visibleMovements = (movements as any[]).filter((item) =>
    `${item.ingredient?.name ?? ""} ${item.movement_type} ${item.notes ?? ""} ${item.branch?.name ?? ""}`.toLowerCase().includes(search.toLowerCase().trim()),
  );
  const visibleValuation = valuation.filter((item) => `${item.name} ${item.unit}`.toLowerCase().includes(search.toLowerCase().trim()));
  const visibleLowStock = lowStock.filter((item: any) => `${item.name} ${item.group_name ?? ""}`.toLowerCase().includes(search.toLowerCase().trim()));
  const visibleWaste = (waste as any[]).filter((item) => `${item.ingredient?.name ?? ""} ${item.reason ?? ""} ${item.request_type ?? ""} ${item.branch?.name ?? ""}`.toLowerCase().includes(search.toLowerCase().trim()));
  const visibleStocktakes = (stocktakes as any[]).filter((take) => (take.items ?? []).some((item: any) => (item.ingredient?.name ?? "").toLowerCase().includes(search.toLowerCase().trim())) || `${take.branch?.name ?? ""} ${take.status ?? ""} ${take.notes ?? ""} ${take.review_notes ?? ""}`.toLowerCase().includes(search.toLowerCase().trim()));

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "movements", label: "سجل الحركات" },
    { id: "valuation", label: "تقييم المخزون" },
    { id: "low", label: "الأصناف الناقصة" },
    { id: "waste", label: "الهالك والتالف" },
    { id: "stocktakes", label: "سجل الجرد" },
  ];

  const exportCurrent = () => {
    if (tab === "movements") csvDownload("inventory-movements.csv", [
      ["التاريخ", "الصنف", "نوع الحركة", "الكمية", "تكلفة الوحدة", "الفرع", "المستخدم", "السبب", "مرجع"],
      ...visibleMovements.map((m: any) => [m.created_at, m.ingredient?.name ?? "", movementLabel(m.movement_type), m.quantity, m.unit_cost, m.branch?.name ?? "", creatorNames.get(m.created_by) ?? "مستخدم غير معروف", m.notes ?? (m.reference_id ? "مرجع مسجل" : "—")]),
    ]);
    if (tab === "valuation") csvDownload("inventory-valuation.csv", [
      ["الصنف", "الرصيد", "الوحدة", "قيمة FIFO", "عدد الدفعات"],
      ...visibleValuation.map((item) => [item.name, item.quantity, item.unit, item.value.toFixed(2), item.batches]),
    ]);
    if (tab === "low") csvDownload("inventory-low-stock.csv", [
      ["الصنف", "الرصيد الحالي", "حد إعادة الطلب", "الوحدة"],
      ...visibleLowStock.map((item: any) => [item.name, item.balance, item.reorder_level, displayUnit(item.base_unit)]),
    ]);
    if (tab === "waste") csvDownload("inventory-waste.csv", [
      ["التاريخ", "الصنف", "النوع", "الكمية", "تكلفة FIFO الفعلية", "القيمة", "الحالة", "السبب", "الفرع"],
      ...visibleWaste.map((item) => [item.created_at, item.ingredient?.name ?? "", item.request_type, `${item.quantity} ${displayUnit(item.ingredient?.base_unit)}`, item.actual_unit_cost ?? "غير متاح", item.actual_unit_cost == null ? "غير متاح" : Number(item.quantity) * Number(item.actual_unit_cost), item.status, item.reason, item.branch?.name ?? ""]),
    ]);
    if (tab === "stocktakes") csvDownload("inventory-stocktakes.csv", [
      ["التاريخ", "الفرع", "الحالة", "الصنف", "الرصيد الدفتري", "الفعلي", "الفرق"],
      ...visibleStocktakes.flatMap((take) => (take.items ?? []).map((item: any) => [take.created_at, take.branch?.name ?? "", take.status, item.ingredient?.name ?? "", item.expected_quantity, item.counted_quantity, item.variance])), 
    ]);
  };

  const loading = tab === "movements" ? movementsLoading : tab === "valuation" ? (layersLoading || stockLoading) : tab === "waste" ? wasteLoading : tab === "stocktakes" ? stocktakesLoading : stockLoading;
  const error = tab === "movements" ? movementsError : tab === "valuation" ? (layersError || stockError) : tab === "waste" ? wasteError : tab === "stocktakes" ? stocktakesError : stockError;
  const movementLabel = (type: string) => ({
    purchase: "استلام مشتريات", sale: "استهلاك مبيعات", waste: "هالك", adjustment: "تسوية",
    transfer_in: "تحويل وارد", transfer_out: "تحويل صادر",
  }[type] ?? type);
  const statusLabel = (status: string) => ({
    pending: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض",
    draft: "مسودة", submitted: "مرسل للمراجعة",
  }[status] ?? status);

  return (
    <ModulePage module="inventory" wide>
      <div className="space-y-5" dir="rtl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">تقارير المخزون</h1>
            <p className="mt-1 text-sm text-muted-foreground">تقارير تشغيلية تفصيلية للمخزن — مستقلة عن التقارير المالية الرئيسية.</p>
          </div>
          <a href="/app/inventory" className="rounded-lg border px-4 py-2 text-sm font-semibold">العودة للمخزون</a>
        </div>

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <article className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">قيمة المخزون المتبقي حسب FIFO</p><p className="mt-2 text-xl font-bold">{money(totalStockValue)}</p></article>
          <article className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">أصناف عند حد الطلب أو أقل</p><p className="mt-2 text-xl font-bold text-amber-600">{number(lowStock.length)}</p></article>
          <article className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">طلبات هالك معتمدة بالفترة</p><p className="mt-2 text-xl font-bold">{number((waste as any[]).filter((x) => x.status === "approved").length)}</p></article>
          <article className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">قيمة الهالك المعتمد بالفترة</p><p className="mt-2 text-xl font-bold">{money(totalWasteValue)}</p></article>
        </section>

        <section className="rounded-xl border bg-card p-4">
          <div className="mb-2 text-xs text-muted-foreground">الفترة تؤثر على الحركات والهالك والجرد. تقييم الرصيد والتنبيهات يعكسان الوضع الحالي للكافيه كله.</div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm"><span className="text-muted-foreground">من تاريخ</span><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-10 w-full rounded-md border bg-background px-3" /></label>
            <label className="space-y-1 text-sm"><span className="text-muted-foreground">إلى تاريخ</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="h-10 w-full rounded-md border bg-background px-3" /></label>
            <label className="space-y-1 text-sm"><span className="text-muted-foreground">الفرع</span><select value={branch} onChange={(e) => setBranch(e.target.value)} className="h-10 w-full rounded-md border bg-background px-3"><option value="all">كل الفروع</option>{branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
            <label className="space-y-1 text-sm"><span className="text-muted-foreground">بحث</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="اسم الصنف أو نوع الحركة..." className="h-10 w-full rounded-md border bg-background px-3" /></label>
          </div>
          {from > to && <p className="mt-2 text-sm text-destructive">تاريخ البداية يجب أن يكون قبل تاريخ النهاية.</p>}
        </section>

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="تقارير المخزون">
          {tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${tab === item.id ? "border-primary bg-primary text-primary-foreground" : "bg-card"}`}>{item.label}</button>)}
          <button type="button" onClick={exportCurrent} className="mr-auto rounded-lg border px-3 py-2 text-sm font-semibold">تصدير CSV</button>
        </div>

        {loading ? <div className="rounded-xl border p-8 text-center text-muted-foreground">جارٍ تحميل التقرير...</div> :
         error ? <div className="rounded-xl border border-destructive p-4 text-sm text-destructive">تعذر تحميل التقرير: {(error as Error).message}</div> :
         tab === "movements" ? (
          <section className="overflow-hidden rounded-xl border bg-card">
            <div className="border-b p-4"><h2 className="font-bold">دفتر حركة الخامات</h2><p className="mt-1 text-xs text-muted-foreground">آخر 500 حركة في الفترة المحددة، مع اسم منفذ الحركة دون إظهار المعرفات الداخلية.</p></div>
            <div className="overflow-x-auto"><table className="w-full min-w-[950px] text-sm"><thead><tr className="border-b text-right text-muted-foreground">{["التاريخ والوقت","الخامة","نوع الحركة","الكمية","تكلفة الوحدة","الفرع","منفذ الحركة","السبب / المرجع"].map(x => <th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>
              {visibleMovements.map((m: any) => <tr key={m.id} className="border-b last:border-0"><td className="p-3 whitespace-nowrap">{new Date(m.created_at).toLocaleString(locale)}</td><td className="p-3 font-medium">{m.ingredient?.name ?? "—"}</td><td className="p-3">{movementLabel(m.movement_type)}</td><td className={`p-3 font-semibold ${Number(m.quantity) < 0 ? "text-destructive" : "text-emerald-600"}`}>{number(m.quantity)} {displayUnit(m.ingredient?.base_unit)}</td><td className="p-3">{unitCost(Number(m.unit_cost))}</td><td className="p-3">{m.branch?.name ?? "—"}</td><td className="p-3">{creatorNames.get(m.created_by) ?? "مستخدم غير معروف"}</td><td className="p-3">{m.notes || (m.reference_id ? "مرجع مسجل" : "—")}</td></tr>)}
              {!visibleMovements.length && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">لا توجد حركات في الفترة المحددة.</td></tr>}
            </tbody></table></div>
          </section>
         ) : tab === "valuation" ? (
          <section className="overflow-hidden rounded-xl border bg-card"><div className="border-b p-4"><h2 className="font-bold">تقييم المخزون بطبقات FIFO</h2><p className="mt-1 text-xs text-muted-foreground">القيمة محسوبة من جميع طبقات FIFO المتبقية، وليست من آخر سعر شراء.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[650px] text-sm"><thead><tr className="border-b text-right text-muted-foreground">{["الخامة","الرصيد في طبقات التكلفة","الوحدة","قيمة الرصيد","عدد الدفعات المتبقية"].map(x => <th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{visibleValuation.map(item => <tr key={item.id} className="border-b last:border-0"><td className="p-3 font-medium">{item.name}</td><td className="p-3">{number(item.quantity)}</td><td className="p-3">{item.unit}</td><td className="p-3 font-semibold">{money(item.value)}</td><td className="p-3">{number(item.batches)}</td></tr>)}{!visibleValuation.length && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">لا توجد طبقات تكلفة متبقية.</td></tr>}</tbody></table></div><div className="border-t p-4 text-left font-bold">إجمالي القيمة: {money(totalStockValue)}</div></section>
         ) : tab === "low" ? (
          <section className="overflow-hidden rounded-xl border bg-card"><div className="border-b p-4"><h2 className="font-bold">قائمة إعادة الطلب</h2><p className="mt-1 text-xs text-muted-foreground">الأصناف النشطة التي وصلت إلى حد إعادة الطلب أو انخفضت عنه، على مستوى مخزون الكافيه المشترك بين الفروع.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[600px] text-sm"><thead><tr className="border-b text-right text-muted-foreground">{["الخامة","الرصيد الحالي","حد إعادة الطلب","الوحدة","المجموعة"].map(x => <th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{visibleLowStock.map((item: any) => <tr key={item.id} className="border-b last:border-0"><td className="p-3 font-medium">{item.name}</td><td className="p-3 font-semibold text-amber-600">{number(item.balance)}</td><td className="p-3">{number(Number(item.reorder_level))}</td><td className="p-3">{displayUnit(item.base_unit)}</td><td className="p-3">{item.group_name || "—"}</td></tr>)}{!visibleLowStock.length && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">لا توجد أصناف ناقصة حالياً.</td></tr>}</tbody></table></div></section>
         ) : tab === "waste" ? (
          <section className="overflow-hidden rounded-xl border bg-card"><div className="border-b p-4"><h2 className="font-bold">طلبات الهالك والتالف والاستخدامات الأخرى</h2><p className="mt-1 text-xs text-muted-foreground">يعرض آخر 500 طلب في الفترة المحددة؛ وإجمالي الهالك المعتمد أعلى الصفحة محسوب من الطلبات المعروضة فقط.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[850px] text-sm"><thead><tr className="border-b text-right text-muted-foreground">{["التاريخ","الخامة","النوع","الكمية","تكلفة FIFO الفعلية","القيمة","الحالة","السبب","الفرع"].map(x => <th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{visibleWaste.map((item) => <tr key={item.id} className="border-b last:border-0"><td className="p-3 whitespace-nowrap">{new Date(item.created_at).toLocaleString(locale)}</td><td className="p-3 font-medium">{item.ingredient?.name ?? "—"}</td><td className="p-3">{item.request_type === "waste" ? "هالك" : item.request_type === "damage" ? "تالف" : "استخدام آخر"}</td><td className="p-3">{number(Number(item.quantity))} {displayUnit(item.ingredient?.base_unit)}</td><td className="p-3">{item.actual_unit_cost == null ? "غير متاح" : money(Number(item.actual_unit_cost))}</td><td className="p-3 font-semibold">{item.actual_unit_cost == null ? "غير متاح" : money(Number(item.quantity) * Number(item.actual_unit_cost))}</td><td className="p-3">{statusLabel(item.status)}</td><td className="p-3">{item.reason}</td><td className="p-3">{item.branch?.name ?? "—"}</td></tr>)}{!visibleWaste.length && <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">لا توجد طلبات هالك في الفترة.</td></tr>}</tbody></table></div></section>
         ) : (
          <section className="space-y-3">{visibleStocktakes.map((take) => <details key={take.id} className="rounded-xl border bg-card"><summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 p-4"><span className="font-semibold">{new Date(take.created_at).toLocaleString(locale)} · {take.branch?.name ?? "فرع"}</span><span className="rounded-md bg-muted px-2 py-1 text-xs">{statusLabel(take.status)}</span></summary><div className="overflow-x-auto border-t p-3"><p className="mb-3 text-sm text-muted-foreground">{take.notes || take.review_notes || "لا توجد ملاحظات"}</p><table className="w-full min-w-[500px] text-sm"><thead><tr className="border-b text-right text-muted-foreground"><th className="p-2">الصنف</th><th className="p-2">الدفتري</th><th className="p-2">الفعلي</th><th className="p-2">الفرق</th></tr></thead><tbody>{(take.items ?? []).map((item: any) => <tr key={item.id} className="border-b last:border-0"><td className="p-2">{item.ingredient?.name ?? "—"}</td><td className="p-2">{number(Number(item.expected_quantity))}</td><td className="p-2">{number(Number(item.counted_quantity))}</td><td className={`p-2 font-semibold ${Number(item.variance) === 0 ? "" : "text-amber-600"}`}>{number(Number(item.variance))}</td></tr>)}</tbody></table></div></details>)}{!visibleStocktakes.length && <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">لا توجد جلسات جرد مطابقة للبحث والفترة.</div>}</section>
         )}
      </div>
    </ModulePage>
  );
}
