import { useMemo, useState } from "react";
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
import { csvDownload } from "@/lib/csv";
import { PAYMENT_METHODS, field, formatDay, type Expense } from "./commercial-types";

type Draft = {
  id: string; expense_date: string; category: string; description: string; vendor: string;
  amount_egp: string; payment_method: string; reference: string; is_recurring: boolean;
};

const today = () => new Date().toISOString().slice(0, 10);
const emptyDraft = (): Draft => ({
  id: "", expense_date: today(), category: "", description: "", vendor: "",
  amount_egp: "", payment_method: "cash", reference: "", is_recurring: false,
});

/** What the platform itself spends: the other half of net profit. */
export function CommercialExpenses({ ar, locale, money, rows, loading, onChanged }: {
  ar: boolean;
  locale: string;
  money: (value: number) => string;
  rows: Expense[];
  loading: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const filtered = useMemo(() => rows.filter((row) => {
    if (from && row.expense_date < from) return false;
    if (to && row.expense_date > to) return false;
    return true;
  }), [rows, from, to]);

  const total = filtered.reduce((sum, row) => sum + Number(row.amount_egp || 0), 0);

  async function save() {
    if (!draft) return;
    setError(""); setSuccess("");
    if (!draft.category.trim() || !draft.description.trim() || !draft.amount_egp || Number(draft.amount_egp) <= 0) {
      setError(tr("اكتب البند والوصف ومبلغًا أكبر من صفر.", "Enter a category, a description and an amount above zero."));
      return;
    }
    setSaving(true);
    const { error: err } = await rpcCall("platform_admin_upsert_expense", {
      _expense_id: draft.id || null,
      _expense_date: draft.expense_date,
      _category: draft.category,
      _description: draft.description,
      _vendor: draft.vendor,
      _amount_egp: Number(draft.amount_egp),
      _payment_method: draft.payment_method || null,
      _reference: draft.reference,
      _is_recurring: draft.is_recurring,
    });
    setSaving(false);
    if (err) { setError(err.message); return; }
    setDraft(null);
    setSuccess(tr("تم حفظ المصروف.", "Expense saved."));
    await onChanged();
  }

  function exportCsv() {
    csvDownload(
      `platform-expenses-${new Date().toISOString().slice(0, 10)}.csv`,
      [tr("التاريخ", "Date"), tr("البند", "Category"), tr("الوصف", "Description"), tr("المورد", "Vendor"),
        tr("المبلغ", "Amount"), tr("طريقة الدفع", "Method"), tr("مرجع", "Reference"), tr("متكرر", "Recurring")],
      filtered.map((row) => [
        row.expense_date, row.category, row.description, row.vendor ?? "", Number(row.amount_egp),
        row.payment_method ?? "", row.reference ?? "", row.is_recurring ? tr("نعم", "Yes") : tr("لا", "No"),
      ]),
    );
  }

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}
      {success && <div role="status" className="rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-700 dark:text-emerald-300">{success}</div>}

      {draft ? (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div>
              <CardTitle>{draft.id ? tr("تعديل مصروف", "Edit expense") : tr("تسجيل مصروف للمنصة", "Record a platform expense")}</CardTitle>
              <CardDescription>{tr("مصروفات التشغيل بتخصم من صافي الربح المسجل.", "Operating expenses reduce the recorded net profit.")}</CardDescription>
            </div>
            <Button size="icon" variant="ghost" onClick={() => setDraft(null)} aria-label={tr("إغلاق", "Close")}><X className="size-4" /></Button>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">{tr("التاريخ", "Date")}
              <Input type="date" value={draft.expense_date} onChange={(e) => setDraft({ ...draft, expense_date: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("البند", "Category")}
              <Input value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} placeholder={tr("مثال: سيرفر / إعلانات", "e.g. server / ads")} />
            </label>
            <label className="space-y-1 text-sm">{tr("الوصف", "Description")}
              <Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("المورد", "Vendor")}
              <Input value={draft.vendor} onChange={(e) => setDraft({ ...draft, vendor: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("المبلغ (جنيه)", "Amount (EGP)")}
              <Input type="number" min="0" step="0.01" value={draft.amount_egp} onChange={(e) => setDraft({ ...draft, amount_egp: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("طريقة الدفع", "Payment method")}
              <select className={field} value={draft.payment_method} onChange={(e) => setDraft({ ...draft, payment_method: e.target.value })}>
                {PAYMENT_METHODS.map((method) => <option key={method.value} value={method.value}>{tr(method.ar, method.en)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm">{tr("مرجع", "Reference")}
              <Input value={draft.reference} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 pt-6 text-sm">
              <input type="checkbox" checked={draft.is_recurring} onChange={(e) => setDraft({ ...draft, is_recurring: e.target.checked })} />
              {tr("مصروف متكرر شهريًا", "Recurring monthly")}
            </label>
            <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
              <Button onClick={() => void save()} disabled={saving}><Save className="me-2 size-4" />{saving ? tr("جارٍ الحفظ...", "Saving...") : tr("حفظ المصروف", "Save expense")}</Button>
              <Button variant="outline" onClick={() => setDraft(null)}>{tr("إلغاء", "Cancel")}</Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{tr("سجّل كل ما تدفعه لتشغيل المنصة، فيدخل في صافي الربح.", "Record everything you pay to run the platform; it feeds net profit.")}</p>
          <Button size="sm" onClick={() => { setError(""); setSuccess(""); setDraft(emptyDraft()); }}><Plus className="me-1 size-4" />{tr("تسجيل مصروف", "Record expense")}</Button>
        </div>
      )}

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="flex items-end gap-2">
              <label className="space-y-1 text-xs text-muted-foreground">{tr("من", "From")}<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <label className="space-y-1 text-xs text-muted-foreground">{tr("إلى", "To")}<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            </div>
            <div className="flex items-center gap-3">
              <Badge variant="outline">{tr("الإجمالي", "Total")}: {money(total)}</Badge>
              <Button size="sm" variant="outline" onClick={exportCsv} disabled={!filtered.length}>{tr("تصدير CSV", "Export CSV")}</Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("التاريخ", "Date")}</TableHead>
                  <TableHead>{tr("البند", "Category")}</TableHead>
                  <TableHead>{tr("الوصف", "Description")}</TableHead>
                  <TableHead>{tr("المورد", "Vendor")}</TableHead>
                  <TableHead>{tr("المبلغ", "Amount")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{tr("جارٍ التحميل...", "Loading...")}</TableCell></TableRow>
                  : filtered.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap">{formatDay(row.expense_date, locale)}</TableCell>
                      <TableCell>{row.category}{row.is_recurring && <span className="ms-1 text-xs text-muted-foreground">({tr("متكرر", "recurring")})</span>}</TableCell>
                      <TableCell>{row.description}</TableCell>
                      <TableCell>{row.vendor || "—"}</TableCell>
                      <TableCell className="font-semibold">{money(Number(row.amount_egp))}</TableCell>
                      <TableCell>
                        <Button size="sm" variant="outline" onClick={() => {
                          setError(""); setSuccess("");
                          setDraft({
                            id: row.id, expense_date: row.expense_date, category: row.category, description: row.description,
                            vendor: row.vendor ?? "", amount_egp: String(row.amount_egp), payment_method: row.payment_method ?? "cash",
                            reference: row.reference ?? "", is_recurring: row.is_recurring,
                          });
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}><Pencil className="me-1 size-3" />{tr("تعديل", "Edit")}</Button>
                      </TableCell>
                    </TableRow>
                  ))}
                {!loading && !filtered.length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{tr("لا توجد مصروفات مسجلة في الفترة.", "No expenses in this period.")}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
