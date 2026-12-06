import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, ExternalLink, Loader2, Plus, Power, Printer, QrCode } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useAppPreferences } from "@/components/app-preferences";

type BranchOption = { id: string; name: string; is_active: boolean };
type PublicMenuToken = {
  id: string;
  token: string;
  branch_id: string;
  branch_name: string;
  table_label: string;
  is_active: boolean;
  created_at: string;
  last_order_at: string | null;
};

export function PublicMenuManager({ tenantId, branches }: { tenantId: string; branches: BranchOption[] }) {
  const queryClient = useQueryClient();
  const { language } = useAppPreferences();
  const isArabic = language === "ar";
  const tr = (ar: string, en: string) => isArabic ? ar : en;
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [tableLabel, setTableLabel] = useState("");
  const [origin, setOrigin] = useState("");

  useEffect(() => { setOrigin(window.location.origin); }, []);
  useEffect(() => {
    if (!branches.some((branch) => branch.id === branchId) && branches[0]) setBranchId(branches[0].id);
  }, [branches, branchId]);

  const accessState = useQuery({
    queryKey: ["tenant-access-state", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_my_tenant_access_state", { _tenant: tenantId });
      if (error) throw error;
      return data as { features?: Record<string, boolean> | string[] | null };
    },
  });
  const qrFeatures = accessState.data?.features;
  const qrEnabled = Array.isArray(qrFeatures)
    ? qrFeatures.includes("all") || qrFeatures.includes("qr_menu")
    : Boolean(qrFeatures && typeof qrFeatures === "object" && qrFeatures.qr_menu !== false);

  const tokensQuery = useQuery({
    queryKey: ["public-menu-tokens", tenantId],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("list_public_menu_tokens", { _tenant: tenantId });
      if (error) throw error;
      return (data ?? []) as PublicMenuToken[];
    },
  });

  const createToken = useMutation({
    mutationFn: async () => {
      const cleanLabel = tableLabel.trim();
      if (!branchId) throw new Error("اختر الفرع أولاً.");
      if (cleanLabel.length < 1 || cleanLabel.length > 80) throw new Error("اكتب رقم أو اسم الترابيزة (حتى 80 حرفًا).");
      const { data, error } = await (supabase as any).rpc("create_public_menu_token", {
        _tenant: tenantId, _branch: branchId, _table_label: cleanLabel,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      setTableLabel("");
      toast.success(tr("تم إنشاء رابط المنيو ورمز QR.", "Menu link and QR code created."));
      await queryClient.invalidateQueries({ queryKey: ["public-menu-tokens", tenantId] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("ميزة منيو QR غير متاحة")) {
        toast.error(tr("ميزة منيو QR غير متاحة في اشتراك الكافيه الحالي. تواصل مع إدارة CAFE OS لتفعيلها.", "QR Menu is not included in the cafe's current subscription. Contact CAFE OS support to enable it."));
        return;
      }
      toast.error(message || tr("تعذر إنشاء رابط المنيو. حاول مرة أخرى.", "Could not create the menu link. Please try again."));
    },
  });

  const toggleToken = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await (supabase as any).rpc("set_public_menu_token_active", { _token_id: id, _is_active: active });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success(tr("تم تحديث حالة رابط المنيو.", "Menu link status updated."));
      await queryClient.invalidateQueries({ queryKey: ["public-menu-tokens", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث الرابط."),
  });

  const menuUrl = (token: string) => origin ? `${origin}/menu/${token}` : "";

  async function copyMenuUrl(token: string) {
    const url = menuUrl(token);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(tr("تم نسخ رابط المنيو.", "Menu link copied."));
    } catch {
      toast.error(tr("تعذر النسخ. افتح الرابط وانسخه يدويًا.", "Could not copy. Open the link and copy it manually."));
    }
  }

  function printQr(token: PublicMenuToken) {
    const url = menuUrl(token.token);
    if (!url) return;
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=360x360&margin=12&data=${encodeURIComponent(url)}`;
    const printWindow = window.open("", "_blank", "width=520,height=680");
    if (!printWindow) { toast.error(tr("اسمح بالنوافذ المنبثقة لهذا الموقع لإكمال الطباعة.", "Allow pop-ups for this site to print the QR code.")); return; }
    const safeLabel = token.table_label.replace(/[&<>"']/g, (value) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[value] ?? value);
    printWindow.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>QR ${safeLabel}</title><style>body{font-family:Arial,sans-serif;text-align:center;padding:24px;color:#111}.brand{display:flex;align-items:center;justify-content:center;gap:8px;direction:ltr;margin:0 auto 22px;color:#111}.brand-mark{display:inline-flex;width:32px;height:32px;align-items:center;justify-content:center;border:2px solid #a7833e;border-radius:9px;color:#a7833e;font-weight:800;font-size:20px}.brand-name{font-weight:800;letter-spacing:2px;font-size:16px}img{width:280px;height:280px;object-fit:contain}h1{font-size:24px}p{font-size:16px}</style></head><body><div class="brand"><span class="brand-mark">C</span><span class="brand-name">CAFE OS</span></div><h1>امسح لفتح المنيو</h1><p>${safeLabel}</p><img src="${qrUrl}" alt="QR menu"><p>CAFE OS</p><script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`);
    printWindow.document.close();
  }

  return (
    <section dir={isArabic ? "rtl" : "ltr"} className="space-y-4 rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2"><QrCode className="size-5 text-primary" /><div><h3 className="text-lg font-bold">{tr("منيو QR والطلب من الترابيزة", "QR Menu & Table Ordering")}</h3><p className="text-sm text-muted-foreground">{tr("أنشئ رابطًا ورمزًا مستقلًا لكل ترابيزة وفرع.", "Create a separate public menu link and QR code for each table and branch.")}</p></div></div>
      <div className="grid gap-3 rounded-xl bg-muted/30 p-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <label className="space-y-1 text-sm font-semibold">{tr("الفرع", "Branch")}
          <select value={branchId} onChange={(event) => setBranchId(event.target.value)} disabled={!branches.length} className="h-11 w-full rounded-lg border bg-background px-3">
            {branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm font-semibold">{tr("رقم / اسم الترابيزة", "Table number / name")}
          <input value={tableLabel} onChange={(event) => setTableLabel(event.target.value)} maxLength={80} placeholder={tr("مثال: T-01", "Example: T-01")} className="h-11 w-full rounded-lg border bg-background px-3" />
        </label>
        <button type="button" disabled={!branches.length || accessState.isLoading || !qrEnabled || createToken.isPending || !tableLabel.trim()} onClick={() => createToken.mutate()} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 font-bold text-primary-foreground disabled:opacity-50">
          {createToken.isPending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {tr("إنشاء QR", "Create QR")}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{tr("الطلب الإلكتروني يعمل عندما تكون الوردية مفتوحة. يتم حساب الأسعار والضريبة داخل قاعدة البيانات، ولا يتم خصم المخزون إلا عند التحصيل. صورة QR تُنشأ من رابط المنيو العام فقط عبر خدمة توليد خارجية.", "Online orders require an open cashier shift. Prices and tax are calculated in the database, and inventory is deducted only at payment. The QR image service receives only the public menu URL.")}</p>
      {!accessState.isLoading && !qrEnabled && <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-700 dark:text-amber-300">{tr("ميزة منيو QR غير متاحة ضمن اشتراك الكافيه الحالي. زر الإنشاء متوقف حتى يتم تفعيل الميزة.", "QR Menu is not available in the current cafe subscription. Creation is disabled until the feature is enabled.")}</p>}
      {tokensQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {tr("جارٍ تحميل روابط المنيو...", "Loading menu links...")}</div>
      ) : tokensQuery.isError ? (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{tokensQuery.error.message}</div>
      ) : !tokensQuery.data?.length ? (
        <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{tr("لم يتم إنشاء روابط QR بعد.", "No QR links have been created yet.")}</div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {tokensQuery.data.map((token) => {
            const url = menuUrl(token.token);
            const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(url)}`;
            return (
              <article key={token.id} className="flex gap-3 rounded-xl border p-3">
                <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
                  {token.is_active && url ? <img src={qrUrl} alt={`QR ${token.table_label}`} className="size-full object-contain" loading="lazy" /> : <span className="text-xs text-muted-foreground">متوقف</span>}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2"><strong>{token.table_label}</strong><span className={`rounded-full px-2 py-1 text-xs ${token.is_active ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>{token.is_active ? tr("نشط", "Active") : tr("متوقف", "Inactive")}</span></div>
                  <p className="text-xs text-muted-foreground">{token.branch_name}</p>
                  <p className="truncate text-xs text-muted-foreground" dir="ltr">{url || "جارٍ تجهيز الرابط..."}</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={!url || !token.is_active} onClick={() => void copyMenuUrl(token.token)} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:opacity-40"><Copy className="size-3.5" /> {tr("نسخ الرابط", "Copy link")}</button>
                    <a href={token.is_active ? url : undefined} target="_blank" rel="noreferrer" aria-disabled={!url || !token.is_active} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold aria-disabled:pointer-events-none aria-disabled:opacity-40"><ExternalLink className="size-3.5" /> {tr("فتح المنيو", "Open menu")}</a>
                    <button type="button" disabled={!url || !token.is_active} onClick={() => printQr(token)} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:opacity-40"><Printer className="size-3.5" /> {tr("طباعة QR", "Print QR")}</button>
                    <button type="button" disabled={toggleToken.isPending} onClick={() => toggleToken.mutate({ id: token.id, active: !token.is_active })} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:opacity-40"><Power className="size-3.5" /> {token.is_active ? tr("إيقاف", "Disable") : tr("تفعيل", "Enable")}</button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
