import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";

type ReportSettings = {
  channel: "email" | "telegram" | "both";
  email: string | null;
  telegram_chat_id: number | null;
  telegram_link_code: string | null;
  telegram_linked_at: string | null;
  send_hour: number;
  enabled: boolean;
  daily_enabled: boolean;
};

const field = "mt-1 h-10 w-full rounded-lg border bg-background px-3";

function makeCode(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function OwnerReportSettings({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const [channel, setChannel] = useState<ReportSettings["channel"]>("telegram");
  const [email, setEmail] = useState("");
  const [sendHour, setSendHour] = useState("22");
  const [enabled, setEnabled] = useState(true);
  // The daily summary is off unless the owner asks for it. Shift close and the
  // stocktake are the reports that arrive by default.
  const [dailyEnabled, setDailyEnabled] = useState(false);

  const { data: settings } = useQuery<ReportSettings | null>({
    queryKey: ["owner-report-settings", tenantId],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("tenant_report_settings")
        .select("channel, email, telegram_chat_id, telegram_link_code, telegram_linked_at, send_hour, enabled, daily_enabled")
        .eq("tenant_id", tenantId)
        .maybeSingle();
      if (error) return null;
      return (data ?? null) as ReportSettings | null;
    },
  });

  useEffect(() => {
    if (!settings) return;
    setChannel(settings.channel);
    setEmail(settings.email ?? "");
    setSendHour(String(settings.send_hour));
    setEnabled(settings.enabled);
    setDailyEnabled(Boolean(settings.daily_enabled));
  }, [settings]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        tenant_id: tenantId,
        channel,
        email: email.trim() || null,
        send_hour: Number(sendHour),
        enabled,
        daily_enabled: dailyEnabled,
        updated_at: new Date().toISOString(),
      };
      const { error } = await (supabase as any)
        .from("tenant_report_settings")
        .upsert(payload, { onConflict: "tenant_id" });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("تم حفظ إعدادات التقارير.");
      await queryClient.invalidateQueries({ queryKey: ["owner-report-settings", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر حفظ الإعدادات."),
  });

  const codeMutation = useMutation({
    mutationFn: async () => {
      const code = makeCode();
      const { error } = await (supabase as any)
        .from("tenant_report_settings")
        .upsert({ tenant_id: tenantId, telegram_link_code: code, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
      if (error) throw error;
      return code;
    },
    onSuccess: async () => {
      toast.success("تم إنشاء كود ربط جديد. ابعت الكود للبوت على تليجرام.");
      await queryClient.invalidateQueries({ queryKey: ["owner-report-settings", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر إنشاء الكود."),
  });

  const { data: chats } = useQuery<{ id: string; chat_id: number; label: string | null }[]>({
    queryKey: ["owner-report-chats", tenantId],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("tenant_report_chats")
        .select("id, chat_id, label")
        .eq("tenant_id", tenantId)
        .order("linked_at", { ascending: true });
      if (error) return [];
      return (data ?? []) as { id: string; chat_id: number; label: string | null }[];
    },
  });

  const removeChatMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await (supabase as any).from("tenant_report_chats").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("تم إزالة الشات. مش هيوصله تقرير تاني.");
      await queryClient.invalidateQueries({ queryKey: ["owner-report-chats", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر إزالة الشات."),
  });

  const botUsername = ((import.meta.env as Record<string, string | undefined>)["VITE_TELEGRAM_BOT_USERNAME"]) ?? "";
  const linkCode = settings?.telegram_link_code ?? null;

  return (
    <section className="mt-6 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-black">تقارير المالك على تليجرام</h3>
          <p className="text-sm text-muted-foreground">تقرير بيوصل لصاحب الكافيه مع كل إغلاق وردية ومع كل جرد، بأرقام الوردية أو الجرد نفسه.</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-bold ${enabled ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>
          {enabled ? "مفعّل" : "متوقف"}
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold">القناة
          <select value={channel} onChange={(event) => setChannel(event.target.value as ReportSettings["channel"])} className={field}>
            <option value="telegram">تليجرام</option>
            <option value="email">إيميل (لسه مش مفعّل)</option>
            <option value="both">الاتنين</option>
          </select>
        </label>
        <label className="block text-sm font-semibold">ميعاد التقرير اليومي (ساعة اليوم)
          <input type="number" min="0" max="23" value={sendHour} onChange={(event) => setSendHour(event.target.value)} className={field} />
        </label>
        <label className="block text-sm font-semibold">إيميل المالك
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="owner@example.com" className={field} />
        </label>
        <label className="flex items-center gap-2 self-end text-sm font-semibold">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          تقارير تليجرام شغالة (إغلاق الوردية والجرد)
        </label>
        <label className="flex items-center gap-2 self-end text-sm font-semibold">
          <input type="checkbox" checked={dailyEnabled} onChange={(event) => setDailyEnabled(event.target.checked)} />
          تقرير يومي إضافي
        </label>
      </div>

      <div className="mt-4 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold">شاتات تليجرام</p>
          <span className="text-xs font-bold text-muted-foreground">
            {chats && chats.length > 0 ? `${chats.length} شات مربوط` : "مفيش شات مربوط"}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">التقرير بيوصل لكل الشاتات دي، وشات صاحب الكافيه بيفضل زي ما هو.</p>
        <ul className="mt-2 space-y-2">
          {(chats ?? []).map((chat) => (
            <li key={chat.id} className="flex items-center justify-between rounded-lg bg-background px-3 py-2 text-sm">
              <span className="font-mono">{chat.chat_id}</span>
              <button
                type="button"
                onClick={() => removeChatMutation.mutate(chat.id)}
                disabled={removeChatMutation.isPending}
                className="text-xs font-bold text-red-600 disabled:opacity-50 dark:text-red-400"
              >
                إزالة
              </button>
            </li>
          ))}
        </ul>
        {linkCode ? (
          <div className="mt-3 space-y-2 text-sm">
            <p>ابعت الكود ده للبوت على تليجرام من الشات اللي عايز تضيفه:</p>
            <code className="block rounded-lg bg-background px-3 py-2 text-center font-mono text-base tracking-widest">{linkCode}</code>
            {botUsername ? (
              <a className="block text-center font-bold text-sky-700 underline dark:text-sky-300" href={`https://t.me/${botUsername}?start=${linkCode}`} target="_blank" rel="noreferrer">
                افتح البوت وابدأ المحادثة
              </a>
            ) : (
              <p className="text-xs text-muted-foreground">افتح البوت على تليجرام وابعت: /start {linkCode}</p>
            )}
            <button type="button" onClick={() => codeMutation.mutate()} disabled={codeMutation.isPending} className="w-full rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-50">
              {codeMutation.isPending ? "جارٍ إنشاء كود..." : "كود جديد"}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => codeMutation.mutate()} disabled={codeMutation.isPending} className="mt-3 w-full rounded-lg border border-sky-600 px-3 py-2 text-sm font-bold text-sky-700 disabled:opacity-50 dark:text-sky-300">
            {codeMutation.isPending ? "جارٍ الإنشاء..." : "إضافة شات تاني"}
          </button>
        )}
      </div>

      <button type="button" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending} className="mt-4 w-full rounded-xl bg-primary py-3 font-bold text-primary-foreground disabled:opacity-50">
        {saveMutation.isPending ? "جارٍ الحفظ..." : "حفظ إعدادات التقرير"}
      </button>
      <p className="mt-2 text-xs text-muted-foreground">الإيميل محتاج مزود إرسال ودومين متحقق. لحد ما يتظبط، التقرير بيوصل على تليجرام.</p>
    </section>
  );
}
