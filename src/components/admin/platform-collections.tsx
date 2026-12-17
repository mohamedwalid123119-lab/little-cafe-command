import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BellRing, RefreshCw, Send } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

/** Called lazily so importing this panel never builds a database client. */
function rpcCall(name: string, args?: Record<string, unknown>) {
  return supabase.rpc(name as never, (args ?? {}) as never) as unknown as Promise<{
    data: unknown;
    error: { message: string } | null;
  }>;
}

type Due = {
  tenant_id: string;
  name: string;
  phone: string | null;
  tenant_status: string;
  plan_name: string | null;
  subscription_status: string | null;
  period_end: string | null;
  days_left: number | null;
  outstanding: number;
  overdue: number;
  last_paid_at: string | null;
  price_egp: number;
  telegram_linked: boolean;
};

type Health = {
  expiry: Array<{ id: string; tenant_name: string; kind: string; days_left: number; period_end: string; notified_at: string | null; attempts: number; last_error: string | null; created_at: string }>;
  signups: Array<{ tenant_id: string; tenant_name: string; signed_up_at: string; notified_at: string | null; attempts: number; last_error: string | null }>;
  tenant_notices: Array<{ id: string; tenant_name: string; text: string | null; sent_at: string | null; created_at: string }>;
  counts: { expiry_failed: number; expiry_pending: number; signup_failed: number; notices_pending: number };
};

/**
 * Who owes money and who is about to run out, with a reminder that actually leaves
 * the building, plus the state of every notice the platform queued.
 */
export function PlatformCollections({ ar, locale, money, onOpenCafe, onRenew }: {
  ar: boolean;
  locale: string;
  money: (value: number) => string;
  onOpenCafe: (tenantId: string) => void;
  onRenew: (tenantId: string) => void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const [dues, setDues] = useState<Due[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const [dueResult, healthResult] = await Promise.all([
      rpcCall("platform_admin_collection_dues", { _horizon_days: 30 }),
      rpcCall("platform_admin_notification_health", { _limit: 20 }),
    ]);
    const first = dueResult.error ?? healthResult.error;
    if (first) setError(first.message);
    else {
      setDues((dueResult.data ?? []) as Due[]);
      setHealth((healthResult.data ?? null) as Health | null);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  function reminderText(row: Due) {
    const end = row.period_end ? new Date(row.period_end).toLocaleDateString(locale) : "";
    return tr(
      `مساء الخير، تذكير من CAFE OS: اشتراك كافيه ${row.name}${end ? ` ينتهي في ${end}` : ""}. للاستمرار في التشغيل برجاء التجديد. تحت أمرك في أي وقت.`,
      `CAFE OS reminder: the subscription for ${row.name}${end ? ` ends on ${end}` : ""}. Please renew to keep the cafe running.`,
    );
  }

  async function sendReminder(row: Due) {
    setBusy(row.tenant_id);
    setError("");
    setNote("");
    const { data, error: err } = await rpcCall("platform_admin_queue_tenant_notice", {
      _tenant_id: row.tenant_id,
      _text: reminderText(row),
    });
    setBusy(null);
    if (err) { setError(err.message); return; }
    const queued = Boolean((data as { queued?: boolean } | null)?.queued);
    if (queued) setNote(tr(`اتجهز تذكير لـ ${row.name} على تليجرام، هيتبعت في الدقايق الجاية.`, `A Telegram reminder for ${row.name} is queued and goes out within minutes.`));
    else setNote(tr(`كافيه ${row.name} مش مربوط بتليجرام، فاستخدم تذكير واتساب من زرار الواتساب.`, `${row.name} has no Telegram chat linked; use the WhatsApp reminder instead.`));
  }

  function whatsapp(row: Due) {
    const digits = (row.phone ?? "").replace(/\D/g, "");
    if (!digits) return null;
    const phone = digits.startsWith("20") ? digits : `20${digits.replace(/^0/, "")}`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(reminderText(row))}`;
  }

  const failed = (health?.counts.expiry_failed ?? 0) + (health?.counts.signup_failed ?? 0);
  const pending = (health?.counts.expiry_pending ?? 0) + (health?.counts.notices_pending ?? 0);

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}
      {note && <div role="status" className="rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-700 dark:text-emerald-300">{note}</div>}

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div>
            <CardTitle>{tr("التحصيل والمستحقات", "Collections and dues")}</CardTitle>
            <CardDescription>{tr("كل كافيه عليه فلوس أو قرب ينتهي، ومعاه تجديد وتذكير في نفس المكان.", "Every cafe that owes money or is about to run out, with renewal and a reminder in place.")}</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "me-2 size-4 animate-spin" : "me-2 size-4"} />{tr("تحديث", "Refresh")}
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {loading && <p className="text-sm text-muted-foreground">{tr("جارٍ التحميل...", "Loading...")}</p>}
          {!loading && !dues.length && <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{tr("مفيش مستحقات ولا اشتراكات قربت تخلص.", "Nothing is owed and no subscription is close to ending.")}</p>}
          {dues.map((row) => (
            <div key={row.tenant_id} className="rounded-xl border p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{row.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {row.plan_name ?? tr("بدون باقة", "No plan")} · {row.phone ?? tr("بدون رقم", "No phone")}
                    {row.last_paid_at ? ` · ${tr("آخر تحصيل", "Last paid")} ${new Date(row.last_paid_at).toLocaleDateString(locale)}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {row.days_left !== null && (
                    <Badge variant={row.days_left <= 3 ? "destructive" : row.days_left <= 7 ? "secondary" : "outline"}>
                      {row.days_left < 0 ? tr("منتهي", "Expired") : tr(`باقي ${row.days_left} يوم`, `${row.days_left} days left`)}
                    </Badge>
                  )}
                  {row.overdue > 0 && <Badge variant="destructive"><AlertTriangle className="me-1 size-3" />{tr("متأخر", "Overdue")} {money(row.overdue)}</Badge>}
                  {row.outstanding > 0 && <Badge variant="outline">{tr("مستحق", "Outstanding")} {money(row.outstanding)}</Badge>}
                  {!row.subscription_status && <Badge variant="secondary">{tr("بدون اشتراك", "No subscription")}</Badge>}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => onRenew(row.tenant_id)}>{tr("تجديد وتحصيل", "Renew & collect")}</Button>
                <Button size="sm" variant="outline" disabled={busy === row.tenant_id} onClick={() => void sendReminder(row)}>
                  <Send className="me-1 size-3" />{busy === row.tenant_id ? tr("جارٍ الإرسال...", "Sending...") : tr("تذكير تليجرام", "Telegram reminder")}
                </Button>
                {whatsapp(row) && (
                  <Button size="sm" variant="outline" asChild>
                    <a href={whatsapp(row) ?? "#"} target="_blank" rel="noreferrer">{tr("تذكير واتساب", "WhatsApp reminder")}</a>
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => onOpenCafe(row.tenant_id)}>{tr("ملف الكافيه", "Cafe file")}</Button>
                {!row.telegram_linked && <span className="self-center text-xs text-muted-foreground">{tr("تليجرام مش مربوط", "Telegram not linked")}</span>}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><BellRing className="size-4" />{tr("صحة التنبيهات", "Notification health")}</CardTitle>
          <CardDescription>{tr("التنبيهات اللي اتبعتت وفشلت، عشان تعرف لو البوت وقع قبل ما العميل يتصل.", "Sent and failed notices, so a broken bot shows up here before a customer calls.")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge variant={failed ? "destructive" : "outline"}>{tr("فشل", "Failed")}: {failed}</Badge>
            <Badge variant={pending ? "secondary" : "outline"}>{tr("في الانتظار", "Pending")}: {pending}</Badge>
            <Badge variant="outline">{tr("تذكيرات الكافيهات", "Cafe reminders")}: {health?.tenant_notices.length ?? 0}</Badge>
          </div>
          <div className="space-y-2">
            {(health?.expiry ?? []).slice(0, 8).map((row) => (
              <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm">
                <span className="min-w-0 truncate">{row.tenant_name} · {row.kind === "trial_ending" ? tr("تجربة", "Trial") : tr("اشتراك", "Paid")} · {tr(`قبل ${row.days_left} يوم`, `${row.days_left} days before`)}</span>
                <span className="flex items-center gap-2">
                  {row.last_error && <span className="max-w-[220px] truncate text-xs text-destructive">{row.last_error}</span>}
                  <Badge variant={row.notified_at ? "default" : row.attempts > 0 ? "destructive" : "secondary"}>
                    {row.notified_at ? tr("اتبعت", "Sent") : row.attempts > 0 ? tr("فشل", "Failed") : tr("منتظر", "Waiting")}
                  </Badge>
                </span>
              </div>
            ))}
            {(health?.signups ?? []).slice(0, 5).map((row) => (
              <div key={row.tenant_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm">
                <span className="min-w-0 truncate">{tr("تسجيل جديد", "New signup")} · {row.tenant_name}</span>
                <Badge variant={row.notified_at ? "default" : row.attempts > 0 ? "destructive" : "secondary"}>
                  {row.notified_at ? tr("اتبعت", "Sent") : row.attempts > 0 ? tr("فشل", "Failed") : tr("منتظر", "Waiting")}
                </Badge>
              </div>
            ))}
            {(health?.tenant_notices ?? []).slice(0, 5).map((row) => (
              <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm">
                <span className="min-w-0 truncate">{tr("تذكير", "Reminder")} · {row.tenant_name} · {(row.text ?? "").slice(0, 60)}</span>
                <Badge variant={row.sent_at ? "default" : "secondary"}>{row.sent_at ? tr("اتبعت", "Sent") : tr("منتظر", "Waiting")}</Badge>
              </div>
            ))}
            {!loading && !(health?.expiry.length ?? 0) && !(health?.signups.length ?? 0) && !(health?.tenant_notices.length ?? 0) && (
              <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{tr("مفيش تنبيهات مسجلة بعد.", "No notices recorded yet.")}</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
