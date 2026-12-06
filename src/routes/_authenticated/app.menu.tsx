import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { BarChart3, BookOpen, LayoutTemplate, QrCode, Search, ToggleLeft, ToggleRight } from "lucide-react";
import { toast } from "sonner";
import { ModulePage } from "@/components/module-page";
import { useAppPreferences } from "@/components/app-preferences";
import { PublicMenuManager } from "@/components/settings/PublicMenuManager";
import { q } from "@/lib/queries";
import { supabase } from "@/integrations/supabase/client";
import { isFeatureEnabled } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/app/menu")({
  head: () => ({ meta: [{ title: "Menu Management — CAFE OS" }] }),
  loader: async ({ context }) => { await context.queryClient.ensureQueryData(q.myMemberships(context.user.id)); },
  component: Page,
});

const templates = [
  { id: "classic", ar: "كلاسيك", en: "Classic Cafe", description: "منيو مقهى دافئ وواضح", style: "bg-[#241b16] text-[#fff8ed]", accent: "bg-[#d6ad69]", sample: "bg-[#3a2a20]" },
  { id: "premium", ar: "بريميوم", en: "Premium Noir", description: "أسود فاخر ولمسات ذهبية", style: "bg-[#090b0b] text-[#f7e9c8]", accent: "bg-[#d4af62]", sample: "bg-[#191a17]" },
  { id: "minimal", ar: "مينيمال", en: "Pure Minimal", description: "أبيض ومساحات نظيفة وتركيز على السعر", style: "bg-[#faf9f6] text-[#242321]", accent: "bg-[#33312d]", sample: "bg-white" },
  { id: "editorial", ar: "إديتوريال", en: "Editorial", description: "ستايل مجلة ومطبوعات راقية", style: "bg-[#f0e5d3] text-[#3b2a20]", accent: "bg-[#a66d45]", sample: "bg-[#e5d5c0]" },
  { id: "botanical", ar: "بوتانيكال", en: "Botanical", description: "أخضر هادئ ودرجات طبيعية", style: "bg-[#14251e] text-[#edf3e8]", accent: "bg-[#b8c99b]", sample: "bg-[#203a2e]" },
  { id: "modern", ar: "مودرن", en: "Modern Pop", description: "ألوان عصرية وبطاقات بارزة", style: "bg-[#f1f4ff] text-[#202344]", accent: "bg-[#6658df]", sample: "bg-white" },
  { id: "bistro", ar: "بيسترو", en: "Bistro Board", description: "قائمة كلاسيكية بتقسيمات واضحة", style: "bg-[#f7f0e4] text-[#35271c]", accent: "bg-[#8e4934]", sample: "bg-[#fffaf1]" },
  { id: "signature", ar: "سيجنتشر", en: "Signature", description: "هوية داكنة ولمسات نحاسية مميزة", style: "bg-[#25131b] text-[#fff0e8]", accent: "bg-[#d18a61]", sample: "bg-[#3a202b]" },
] as const;

function Page() {
  const { user } = Route.useRouteContext();
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const { language } = useAppPreferences();
  const membership = memberships[0];
  if (!membership) return <ModulePage module="menu">{language === "ar" ? "لا يوجد كافيه مرتبط بحسابك." : "No cafe is linked to your account."}</ModulePage>;
  return <ModulePage module="menu" wide><MenuPage tenantId={membership.tenant_id} /></ModulePage>;
}

function MenuPage({ tenantId }: { tenantId: string }) {
  const { language } = useAppPreferences();
  const ar = language === "ar";
  const tr = (a: string, e: string) => ar ? a : e;
  const qc = useQueryClient();
  const [tab, setTab] = useState<"overview" | "items" | "design" | "qr" | "stats">("overview");
  const [search, setSearch] = useState("");
  const { data: products } = useSuspenseQuery(q.products(tenantId));
  const { data: categories } = useSuspenseQuery(q.categories(tenantId));
  const { data: branches } = useSuspenseQuery(q.branches(tenantId));
  const subscription = useQuery(q.subscription(tenantId));
  const qrFeatures = (subscription.data?.plan as { features?: Record<string, boolean> | string[] | null } | null)?.features;
  const qrEnabled = Boolean(subscription.data && isFeatureEnabled(qrFeatures, "qr_menu"));
  const setting = useQuery({
    queryKey: ["tenant-menu-settings", tenantId],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("tenant_menu_settings").select("*").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return data as { template_key: string; ordering_enabled: boolean } | null;
    },
  });
  const selected = setting.data?.template_key ?? "classic";
  const saveSetting = useMutation({
    mutationFn: async (patch: { template_key?: string; ordering_enabled?: boolean }) => {
      const { error } = await supabase.from("tenant_menu_settings").upsert({
        tenant_id: tenantId, template_key: patch.template_key ?? selected,
        ordering_enabled: patch.ordering_enabled ?? setting.data?.ordering_enabled ?? true,
        updated_at: new Date().toISOString(),
      }, { onConflict: "tenant_id" });
      if (error) throw error;
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["tenant-menu-settings", tenantId] }); toast.success(tr("تم حفظ إعدادات المنيو", "Menu settings saved")); },
    onError: (e) => toast.error(e instanceof Error ? e.message : tr("تعذر الحفظ", "Save failed")),
  });
  const toggle = useMutation({
    mutationFn: async ({ table, id, enabled }: { table: "products" | "categories"; id: string; enabled: boolean }) => {
      const { error } = await (supabase as any).from(table).update({ menu_enabled: enabled } as never).eq("id", id).eq("tenant_id", tenantId);
      if (error) throw error;
    },
    onSuccess: async (_data, vars) => { await qc.invalidateQueries({ queryKey: [vars.table, tenantId] }); toast.success(tr("تم تحديث الظهور في المنيو", "Menu visibility updated")); },
    onError: (e) => toast.error(e instanceof Error ? e.message : tr("تعذر التحديث", "Update failed")),
  });
  const visible = products.filter((p: any) => p.is_active && p.menu_enabled !== false && !p.deleted_at);
  const hidden = products.filter((p: any) => p.is_active && p.menu_enabled === false && !p.deleted_at);
  const filtered = products.filter((p: any) => p.name.toLowerCase().includes(search.toLowerCase()));
  const stats = useQuery({
    queryKey: ["menu-analytics", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from("order_items").select("product_name,quantity,unit_price,order:orders!inner(tenant_id,payment_status)").eq("tenant_id", tenantId).eq("order.payment_status", "paid");
      if (error) throw error;
      const map = new Map<string, { quantity: number; revenue: number }>();
      for (const row of data ?? []) { const v = map.get(row.product_name) ?? { quantity: 0, revenue: 0 }; v.quantity += Number(row.quantity); v.revenue += Number(row.quantity) * Number(row.unit_price); map.set(row.product_name, v); }
      return [...map].map(([name, v]) => ({ name, ...v })).sort((a,b) => b.quantity-a.quantity).slice(0, 10);
    },
    enabled: tab === "stats",
  });
  const nav = [
    ["overview", tr("نظرة عامة", "Overview"), BookOpen],
    ["items", tr("الأصناف والأقسام", "Items & categories"), Search],
    ["design", tr("القوالب", "Templates"), LayoutTemplate],
    ["qr", "QR", QrCode],
    ["stats", tr("الإحصائيات", "Analytics"), BarChart3],
  ] as const;
  return <div dir={ar ? "rtl" : "ltr"} className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-black">{tr("إدارة المنيو", "Menu Management")}</h1><p className="mt-1 text-sm text-muted-foreground">{tr("منيو موحد لكل الفروع، والأصناف تُسحب مباشرة من المنتجات.", "One shared menu across branches, sourced directly from Products.")}</p></div><button onClick={() => setTab("qr")} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground"><QrCode className="size-4"/>{tr("إدارة QR", "Manage QR")}</button></header>
    <nav className="flex gap-2 overflow-x-auto border-b pb-2">{nav.map(([id,label,Icon]) => <button key={id} onClick={() => setTab(id)} className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${tab===id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}><Icon className="size-4"/>{label}</button>)}</nav>
    {tab==="overview" && <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[[tr("كل المنتجات","All products"),products.length],[tr("ظاهر في المنيو","Visible"),visible.length],[tr("مخفي من المنيو","Hidden"),hidden.length],[tr("الأقسام النشطة","Active categories"),categories.filter((c:any)=>c.is_active&&c.menu_enabled!==false&&!c.deleted_at).length]].map(([label,value])=><div key={String(label)} className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-black">{value}</p></div>)}</div>
      <section className="rounded-xl border bg-card p-4"><h2 className="font-bold">{tr("الطلب الإلكتروني من QR","QR online ordering")}</h2><p className="my-2 text-sm text-muted-foreground">{tr("إيقاف الطلب يمنع إرسال طلبات جديدة من كل أكواد الترابيزات، دون حذف الأكواد أو إخفاء المنيو.", "Disabling ordering blocks new QR orders across all tables without deleting QR links or hiding the menu.")}</p><button disabled={saveSetting.isPending} onClick={()=>saveSetting.mutate({ordering_enabled:!(setting.data?.ordering_enabled??true)})} className="rounded-lg border px-4 py-2 text-sm font-bold">{(setting.data?.ordering_enabled??true)?tr("الطلب مفعّل","Ordering enabled"):tr("الطلب متوقف","Ordering disabled")}</button></section>
    </div>}
    {tab==="items" && <div className="space-y-4">
      <section className="rounded-xl border bg-card p-4"><h2 className="mb-3 font-bold">{tr("الأقسام","Categories")}</h2><div className="grid gap-2 sm:grid-cols-2">{categories.map((c:any)=><div key={c.id} className="flex items-center justify-between gap-3 rounded-lg border p-3"><span className="font-semibold">{c.name}</span><button disabled={!c.is_active||toggle.isPending} onClick={()=>toggle.mutate({table:"categories",id:c.id,enabled:c.menu_enabled===false})} className="rounded-md border px-3 py-1.5 text-xs font-bold">{c.menu_enabled===false?tr("مخفي","Hidden"):tr("ظاهر","Visible")}</button></div>)}</div></section>
      <section className="rounded-xl border bg-card p-4"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">{tr("منتجات الكافيه","Cafe products")}</h2><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={tr("ابحث عن منتج","Search products")} className="h-10 rounded-lg border bg-background px-3 text-sm"/></div><div className="divide-y">{filtered.map((p:any)=><div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><b>{p.name}</b><p className="text-xs text-muted-foreground">{(p.product_variants??[]).filter((v:any)=>v.is_active).map((v:any)=>v.name+" · "+Number(v.selling_price).toFixed(2)).join(" / ")}</p></div><button disabled={!p.is_active||toggle.isPending} onClick={()=>toggle.mutate({table:"products",id:p.id,enabled:p.menu_enabled===false})} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-bold">{p.menu_enabled===false?<ToggleLeft className="size-4"/>:<ToggleRight className="size-4 text-emerald-500"/>}{p.menu_enabled===false?tr("مخفي من المنيو","Hidden"):tr("ظاهر في المنيو","Visible")}</button></div>)}</div></section>
      <p className="text-xs text-muted-foreground">{tr("إخفاء منتج من المنيو لا يحذفه ولا يوقف بيعه من الكاشير أو يؤثر على المخزون. الاسم والسعر والأحجام تُقرأ من المنتجات نفسها.", "Hiding a product here does not delete it, disable POS sales, or affect inventory. Names, prices and variants come from Products.")}</p>
    </div>}
    {tab==="design" && <section className="rounded-xl border bg-card p-4"><h2 className="mb-1 font-bold">{tr("اختيار قالب عرض المنيو","Choose a menu template")}</h2><p className="mb-4 text-sm text-muted-foreground">{tr("القالب المختار يُطبق على المنيو العام لكل الفروع.", "The selected template applies to the public menu across all branches.")}</p><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{templates.map(t=><button key={t.id} disabled={saveSetting.isPending} onClick={()=>saveSetting.mutate({template_key:t.id})} className={`rounded-xl border p-3 text-start ${selected===t.id?"border-primary ring-2 ring-primary/20":""}`}><div className={`relative min-h-48 overflow-hidden rounded-xl p-4 ${t.style}`}>
        <div className="flex items-center justify-between text-[10px] font-black tracking-[0.22em]"><span>CAFE OS</span><span className={`size-3 rounded-full ${t.accent}`}/></div>
        <p className={`mt-5 text-xl font-black ${t.id==="editorial"||t.id==="bistro"?"font-serif":""}`}>{ar?t.ar:t.en}</p>
        <p className="mt-1 text-[9px] opacity-65">COFFEE · DESSERT · SIGNATURE DRINKS</p>
        <div className={`mt-4 rounded-lg p-3 ${t.sample}`}>
          <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-bold">{tr("لاتيه بالفانيليا","Vanilla Latte")}</span><span className={`text-[10px] font-black ${t.id==="modern"?"text-[#6658df]":""}`}>85 EGP</span></div>
          <div className="mt-2 h-px w-full bg-current/15"/>
          <div className="mt-2 flex items-center justify-between gap-2"><span className="text-[10px] opacity-75">{tr("كابتشينو","Cappuccino")}</span><span className="text-[10px] font-bold">75 EGP</span></div>
        </div>
        <div className={`absolute -bottom-8 -left-5 size-20 rounded-full opacity-10 ${t.accent}`}/>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2"><b>{ar?t.ar:t.en}</b>{selected===t.id&&<span className="rounded-full bg-primary/10 px-2 py-1 text-[10px] font-bold text-primary">{tr("مُفعّل","Active")}</span>}</div>
      <p className="mt-1 text-xs text-muted-foreground">{t.description}</p></button>)}</div></section>}
    {tab==="qr" && <PublicMenuManager tenantId={tenantId} branches={branches} enabled={qrEnabled && !subscription.isLoading}/>}
    {tab==="stats" && <section className="rounded-xl border bg-card p-4"><h2 className="mb-3 font-bold">{tr("الأكثر طلبًا ومبيعات","Most ordered & sales")}</h2>{stats.isLoading?<p className="text-sm text-muted-foreground">{tr("جارٍ التحميل...","Loading...")}</p>:stats.isError?<p className="text-sm text-destructive">{stats.error.message}</p>:stats.data?.length?<div className="divide-y">{stats.data.map((x,i)=><div key={x.name} className="flex justify-between gap-3 py-3"><div><b>{i+1}. {x.name}</b><p className="text-xs text-muted-foreground">{x.quantity} {tr("وحدة","units")}</p></div><b>{x.revenue.toFixed(2)} EGP</b></div>)}</div>:<p className="text-sm text-muted-foreground">{tr("لا توجد مبيعات محصلة بعد.","No paid sales yet.")}</p>}</section>}
  </div>;
}
