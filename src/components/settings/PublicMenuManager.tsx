import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, ExternalLink, Loader2, Plus, Power, Printer, QrCode } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";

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

export function PublicMenuManager({
  tenantId,
  branches,
}: {
  tenantId: string;
  branches: BranchOption[];
}) {
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [tableLabel, setTableLabel] = useState("");
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (!branches.some((branch) => branch.id === branchId) && branches[0]) {
      setBranchId(branches[0].id);
    }
  }, [branches, branchId]);

  const tokensQuery = useQuery({
    queryKey: ["public-menu-tokens", tenantId],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("list_public_menu_tokens", {
        _tenant: tenantId,
      });
      if (error) throw error;
      return (data ?? []) as PublicMenuToken[];
    },
  });

  const createToken = useMutation({
    mutationFn: async () => {
      const cleanLabel = tableLabel.trim();
      if (!branchId) throw new Error("اختر الفرع أولاً.");
      if (cleanLabel.length < 1 || cleanLabel.length > 80) {
        throw new Error("اكتب رقم أو اسم الترابيزة (حتى 80 حرفًا).");
      }
      const { data, error } = await (supabase as any).rpc("create_public_menu_token", {
        _tenant: tenantId,
        _branch: branchId,
        _table_label: cleanLabel,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      setTableLabel("");
      toast.success("تم إنشاء رابط المنيو ورمز QR.");
      await queryClient.invalidateQueries({ queryKey: ["public-menu-tokens", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر إنشاء رابط المنيو."),
  });

  const toggleToken = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await (supabase as any).rpc("set_public_menu_token_active", {
        _token_id: id,
        _is_active: active,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("تم تحديث حالة رابط المنيو.");
      await queryClient.invalidateQueries({ queryKey: ["public-menu-tokens", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث الرابط."),
  });

  function menuUrl(token: string) {
    return origin ? `${origin}/menu/${token}` : "";
  }

  async function copyMenuUrl(token: string) {
    const url = menuUrl(token);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("تم نسخ رابط المنيو.");
    } catch {
      toast.error("تعذر النسخ. افتح الرابط وانسخه يدويًا.");
    }
  }

  function printQr(token: PublicMenuToken) {
    const url = menuUrl(token.token);
    if (!url) return;
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=360x360&margin=12&data=${encodeURIComponent(url)}`;
    const printWindow = window.open("", "_blank", "width=520,height=680");
    if (!printWindow) {
      toast.error("اسمح بالنوافذ المنبثقة لهذا الموقع لإكمال الطباعة.");
      return;
    }
    const safeLabel = token.table_label.replace(/[&<>"']/g, (value) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[value] ?? value);
    printWindow.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>QR ${safeLabel}</title><style>body{font-family:Arial,sans-serif;text-align:center;padding:24px;color:#111}img{width:280px;height:280px;object-fit:contain}h1{font-size:24px}p{font-size:16px}</style></head><body><h1>امسح لفتح المنيو</h1><p>${safeLabel}</p><img src="${qrUrl}" alt="QR menu"><p>CAFE OS</p><script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`);
    printWindow.document.close();
  }

  return (
    <section dir="rtl" className="space-y-4 rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2">
        <QrCode className="size-5 text-primary" />
        <div>
          <h3 className="text-lg font-bold">منيو QR والطلب من الترابيزة</h3>
          <p className="text-sm text-muted-foreground">أنشئ رابطًا ورمزًا مستقلًا لكل ترابيزة وفرع.</p>
        </div>
      </div>

      <div className="grid gap-3 rounded-xl bg-muted/30 p-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <label className="space-y-1 text-sm font-semibold">
          الفرع
          <select value={branchId} onChange={(event) => setBranchId(event.target.value)} disabled={!branches.length} className="h-11 w-full rounded-lg border bg-background px-3">
            {branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm font-semibold">
          رقم / اسم الترابيزة
          <input value={tableLabel} onChange={(event) => setTableLabel(event.target.value)} maxLength={80} placeholder="مثال: T-01" className="h-11 w-full rounded-lg border bg-background px-3" />
        </label>
        <button type="button" disabled={!branches.length || createToken.isPending || !tableLabel.trim()} onClick={() => createToken.mutate()} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 font-bold text-primary-foreground disabled:opacity-50">
          {createToken.isPending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          إنشاء QR
        </button>
      </div>

      <p className="text-xs text-muted-foreground">الطلب الإلكتروني يعمل عندما تكون الوردية مفتوحة. يتم حساب الأسعار والضريبة داخل قاعدة البيانات، ولا يتم خصم المخزون إلا عند التحصيل. صورة QR تُنشأ من رابط المنيو العام فقط عبر خدمة توليد خارجية.</p>

      {tokensQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> جارٍ تحميل روابط المنيو...</div>
      ) : tokensQuery.isError ? (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{tokensQuery.error.message}</div>
      ) : !tokensQuery.data?.length ? (
        <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">لم يتم إنشاء روابط QR بعد.</div>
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
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{token.table_label}</strong>
                    <span className={`rounded-full px-2 py-1 text-xs ${token.is_active ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>{token.is_active ? "نشط" : "متوقف"}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{token.branch_name}</p>
                  <p className="truncate text-xs text-muted-foreground" dir="ltr">{url || "جارٍ تجهيز الرابط..."}</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={!url || !token.is_active} onClick={() => void copyMenuUrl(token.token)} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:opacity-40"><Copy className="size-3.5" /> نسخ الرابط</button>
                    <a href={url || undefined} target="_blank" rel="noreferrer" aria-disabled={!url || !token.is_active} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold aria-disabled:pointer-events-none aria-disabled:opacity-40"><ExternalLink className="size-3.5" /> فتح المنيو</a>
                    <button type="button" disabled={!url || !token.is_active} onClick={() => printQr(token)} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:opacity-40"><Printer className="size-3.5" /> طباعة QR</button>
                    <button type="button" disabled={toggleToken.isPending} onClick={() => toggleToken.mutate({ id: token.id, active: !token.is_active })} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold disabled:opacity-40"><Power className="size-3.5" /> {token.is_active ? "إيقاف" : "تفعيل"}</button>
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
