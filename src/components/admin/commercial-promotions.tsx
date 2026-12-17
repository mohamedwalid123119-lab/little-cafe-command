import { useState } from "react";
import { Pencil, Plus, Save, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";

/** The admin RPCs, called without letting the generated argument types narrow the payloads. */
function rpcCall(name: string, args?: Record<string, unknown>) {
  return supabase.rpc(name as never, (args ?? {}) as never) as unknown as Promise<{
    data: unknown;
    error: { message: string } | null;
  }>;
}
import { dayToIso, field, formatDay, type Plan, type Promotion } from "./commercial-types";

type Draft = {
  id: string; code: string; name: string; description: string; discount_type: "percent" | "fixed";
  discount_value: string; starts_at: string; ends_at: string; max_redemptions: string;
  plan_id: string; is_active: boolean;
};

const emptyDraft = (): Draft => ({
  id: "", code: "", name: "", description: "", discount_type: "percent", discount_value: "",
  starts_at: "", ends_at: "", max_redemptions: "", plan_id: "", is_active: true,
});

/** Discount codes the invoice form can actually redeem, and how often they were used. */
export function CommercialPromotions({ ar, locale, money, plans, rows, loading, onChanged }: {
  ar: boolean;
  locale: string;
  money: (value: number) => string;
  plans: Plan[];
  rows: Promotion[];
  loading: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function save(next?: Draft) {
    const target = next ?? draft;
    if (!target) return;
    setError(""); setSuccess("");
    if (target.code.trim().length < 3 || !target.name.trim() || !target.discount_value || Number(target.discount_value) <= 0) {
      setError(tr("الكود ٣ حروف على الأقل، والاسم مطلوب، وقيمة الخصم أكبر من صفر.", "Code needs 3+ characters, a name, and a discount above zero."));
      return;
    }
    setSaving(true);
    const { error: err } = await rpcCall("platform_admin_upsert_promotion", {
      _promotion_id: target.id || null,
      _code: target.code.trim().toUpperCase(),
      _name: target.name,
      _description: target.description,
      _discount_type: target.discount_type,
      _discount_value: Number(target.discount_value),
      _starts_at: dayToIso(target.starts_at),
      _ends_at: dayToIso(target.ends_at),
      _max_redemptions: target.max_redemptions ? Number(target.max_redemptions) : null,
      _plan_id: target.plan_id || null,
      _is_active: target.is_active,
    });
    setSaving(false);
    if (err) { setError(err.message); return; }
    setDraft(null);
    setSuccess(tr("تم حفظ الكوبون.", "Coupon saved."));
    await onChanged();
  }

  function openEdit(row: Promotion) {
    setError(""); setSuccess("");
    setDraft({
      id: row.id, code: row.code, name: row.name, description: row.description ?? "",
      discount_type: row.discount_type, discount_value: String(row.discount_value),
      starts_at: row.starts_at?.slice(0, 10) ?? "", ends_at: row.ends_at?.slice(0, 10) ?? "",
      max_redemptions: row.max_redemptions ? String(row.max_redemptions) : "", plan_id: row.plan_id ?? "",
      is_active: row.is_active,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function toggle(row: Promotion) {
    void save({
      id: row.id, code: row.code, name: row.name, description: row.description ?? "",
      discount_type: row.discount_type, discount_value: String(row.discount_value),
      starts_at: row.starts_at?.slice(0, 10) ?? "", ends_at: row.ends_at?.slice(0, 10) ?? "",
      max_redemptions: row.max_redemptions ? String(row.max_redemptions) : "", plan_id: row.plan_id ?? "",
      is_active: !row.is_active,
    });
  }

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}
      {success && <div role="status" className="rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-700 dark:text-emerald-300">{success}</div>}

      {draft ? (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div>
              <CardTitle>{draft.id ? tr("تعديل كوبون", "Edit coupon") : tr("كوبون جديد", "New coupon")}</CardTitle>
              <CardDescription>{tr("الكود بيتحقق من الصلاحية والحدود تلقائيًا وقت تسجيل الفاتورة.", "Validity and limits are checked automatically when an invoice is recorded.")}</CardDescription>
            </div>
            <Button size="icon" variant="ghost" onClick={() => setDraft(null)} aria-label={tr("إغلاق", "Close")}><X className="size-4" /></Button>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">{tr("الكود", "Code")}
              <Input value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} placeholder="WELCOME20" dir="ltr" />
            </label>
            <label className="space-y-1 text-sm">{tr("الاسم", "Name")}
              <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("نوع الخصم", "Discount type")}
              <select className={field} value={draft.discount_type} onChange={(e) => setDraft({ ...draft, discount_type: e.target.value as Draft["discount_type"] })}>
                <option value="percent">{tr("نسبة %", "Percent %")}</option>
                <option value="fixed">{tr("مبلغ ثابت", "Fixed amount")}</option>
              </select>
            </label>
            <label className="space-y-1 text-sm">{tr("القيمة", "Value")}
              <Input type="number" min="0" step="0.01" value={draft.discount_value} onChange={(e) => setDraft({ ...draft, discount_value: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("يبدأ", "Starts")}
              <Input type="date" value={draft.starts_at} onChange={(e) => setDraft({ ...draft, starts_at: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("ينتهي", "Ends")}
              <Input type="date" value={draft.ends_at} onChange={(e) => setDraft({ ...draft, ends_at: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("أقصى استخدام (فارغ = بلا حد)", "Max uses (blank = unlimited)")}
              <Input type="number" min="1" value={draft.max_redemptions} onChange={(e) => setDraft({ ...draft, max_redemptions: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("مخصص لباقة (اختياري)", "Plan specific (optional)")}
              <select className={field} value={draft.plan_id} onChange={(e) => setDraft({ ...draft, plan_id: e.target.value })}>
                <option value="">{tr("كل الباقات", "All plans")}</option>
                {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name_ar}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">{tr("الوصف", "Description")}
              <Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 pt-6 text-sm">
              <input type="checkbox" checked={draft.is_active} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} />
              {tr("الكوبون شغال", "Coupon active")}
            </label>
            <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
              <Button onClick={() => void save()} disabled={saving}><Save className="me-2 size-4" />{saving ? tr("جارٍ الحفظ...", "Saving...") : tr("حفظ الكوبون", "Save coupon")}</Button>
              <Button variant="outline" onClick={() => setDraft(null)}>{tr("إلغاء", "Cancel")}</Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{tr("الكوبونات اللي بتتكتب في خانة «كود الخصم» على الفاتورة.", "The coupons the invoice form's discount-code field accepts.")}</p>
          <Button size="sm" onClick={() => { setError(""); setSuccess(""); setDraft(emptyDraft()); }}><Plus className="me-1 size-4" />{tr("كوبون جديد", "New coupon")}</Button>
        </div>
      )}

      <Card>
        <CardContent className="overflow-x-auto p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tr("الكود", "Code")}</TableHead>
                <TableHead>{tr("الاسم", "Name")}</TableHead>
                <TableHead>{tr("الخصم", "Discount")}</TableHead>
                <TableHead>{tr("الاستخدام", "Used")}</TableHead>
                <TableHead>{tr("الفترة", "Window")}</TableHead>
                <TableHead>{tr("الحالة", "Status")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{tr("جارٍ التحميل...", "Loading...")}</TableCell></TableRow>
                : rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs">{row.code}</TableCell>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{row.discount_type === "percent" ? `${Number(row.discount_value)}%` : money(Number(row.discount_value))}</TableCell>
                    <TableCell>{row.redemption_count}{row.max_redemptions ? ` / ${row.max_redemptions}` : ""}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {row.starts_at || row.ends_at ? `${formatDay(row.starts_at, locale)} — ${formatDay(row.ends_at, locale)}` : tr("مفتوح", "Open")}
                    </TableCell>
                    <TableCell><Badge variant={row.is_active ? "default" : "secondary"}>{row.is_active ? tr("شغال", "Active") : tr("موقوف", "Paused")}</Badge></TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Button size="sm" variant="outline" onClick={() => openEdit(row)}><Pencil className="me-1 size-3" />{tr("تعديل", "Edit")}</Button>
                      <Button size="sm" variant="ghost" onClick={() => toggle(row)} disabled={saving}>{row.is_active ? tr("إيقاف", "Pause") : tr("تشغيل", "Activate")}</Button>
                    </TableCell>
                  </TableRow>
                ))}
              {!loading && !rows.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{tr("لا توجد كوبونات بعد.", "No coupons yet.")}</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
