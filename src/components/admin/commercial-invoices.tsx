import { useMemo, useState } from "react";
import { Pencil, Plus, Save, Search, X } from "lucide-react";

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
import {
  BILLING_STATUS, PAYMENT_METHODS, dayToIso, field, formatDay,
  type BillingRecord, type SubscriptionOption, type Tenant,
} from "./commercial-types";

type Draft = {
  id: string; tenant_id: string; subscription_id: string; amount_egp: string; promotion_code: string;
  status: string; payment_method: string; reference: string; description: string;
  period_start: string; period_end: string; due_at: string;
};

const emptyDraft = (): Draft => ({
  id: "", tenant_id: "", subscription_id: "", amount_egp: "", promotion_code: "", status: "pending",
  payment_method: "cash", reference: "", description: "", period_start: "", period_end: "", due_at: "",
});

/** The platform's own invoice ledger: every record, filterable, with the form that writes one. */
export function CommercialInvoices({ ar, locale, money, tenants, subscriptions, records, loading, onChanged }: {
  ar: boolean;
  locale: string;
  money: (value: number) => string;
  tenants: Tenant[];
  subscriptions: SubscriptionOption[];
  records: BillingRecord[];
  loading: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [search, setSearch] = useState("");
  const [tenantFilter, setTenantFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const tenantName = (id: string) => records.find((row) => row.tenant_id === id)?.tenant?.name
    ?? tenants.find((tenant) => tenant.id === id)?.name ?? "—";

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return records.filter((row) => {
      if (tenantFilter && row.tenant_id !== tenantFilter) return false;
      if (statusFilter && row.status !== statusFilter) return false;
      if (from && (!row.created_at || row.created_at.slice(0, 10) < from)) return false;
      if (to && (!row.created_at || row.created_at.slice(0, 10) > to)) return false;
      if (!term) return true;
      return [row.invoice_number, row.reference, row.description, row.tenant?.name, tenantName(row.tenant_id)]
        .some((value) => (value ?? "").toString().toLowerCase().includes(term));
    });
  }, [records, search, tenantFilter, statusFilter, from, to]);

  function openNew() {
    setError(""); setSuccess("");
    setDraft(emptyDraft());
  }

  function openEdit(row: BillingRecord) {
    setError(""); setSuccess("");
    setDraft({
      id: row.id, tenant_id: row.tenant_id, subscription_id: row.subscription_id ?? "",
      amount_egp: String(row.subtotal_egp ?? row.amount_egp), promotion_code: "", status: row.status,
      payment_method: row.payment_method ?? "cash", reference: row.reference ?? "",
      description: row.description ?? "", period_start: row.period_start?.slice(0, 10) ?? "",
      period_end: row.period_end?.slice(0, 10) ?? "", due_at: row.due_at?.slice(0, 10) ?? "",
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function save() {
    if (!draft) return;
    setError(""); setSuccess("");
    if (!draft.tenant_id || !draft.amount_egp || Number(draft.amount_egp) < 0) {
      setError(tr("اختر كافيه وأدخل مبلغًا صحيحًا.", "Choose a cafe and enter a valid amount."));
      return;
    }
    setSaving(true);
    const { error: err } = await rpcCall("platform_admin_record_billing", {
      _record_id: draft.id || null,
      _tenant_id: draft.tenant_id,
      _subscription_id: draft.subscription_id || null,
      _amount_egp: Number(draft.amount_egp),
      _status: draft.status,
      _payment_method: draft.payment_method || null,
      _promotion_code: draft.id ? null : (draft.promotion_code || null),
      _reference: draft.reference,
      _description: draft.description,
      _period_start: dayToIso(draft.period_start),
      _period_end: dayToIso(draft.period_end),
      _due_at: dayToIso(draft.due_at),
    });
    setSaving(false);
    if (err) { setError(err.message); return; }
    setDraft(null);
    setSuccess(tr("تم حفظ الفاتورة.", "Invoice saved."));
    await onChanged();
  }

  function exportCsv() {
    csvDownload(
      `platform-invoices-${new Date().toISOString().slice(0, 10)}.csv`,
      [tr("رقم الفاتورة", "Invoice"), tr("الكافيه", "Cafe"), tr("قبل الخصم", "Subtotal"), tr("الخصم", "Discount"),
        tr("الإجمالي", "Total"), tr("الحالة", "Status"), tr("طريقة الدفع", "Method"), tr("الاستحقاق", "Due"),
        tr("التحصيل", "Paid at"), tr("مرجع", "Reference"), tr("وصف", "Description")],
      filtered.map((row) => [
        row.invoice_number, row.tenant?.name ?? tenantName(row.tenant_id), Number(row.subtotal_egp ?? row.amount_egp),
        Number(row.discount_amount_egp ?? 0), Number(row.amount_egp), BILLING_STATUS[row.status]?.[ar ? "ar" : "en"] ?? row.status,
        row.payment_method ?? "", row.due_at?.slice(0, 10) ?? "", row.paid_at?.slice(0, 10) ?? "", row.reference ?? "", row.description ?? "",
      ]),
    );
  }

  const openSubscription = draft
    ? subscriptions.filter((row) => row.tenant_id === draft.tenant_id)
    : [];

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}
      {success && <div role="status" className="rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-700 dark:text-emerald-300">{success}</div>}

      {draft ? (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div>
              <CardTitle>{draft.id ? tr("تعديل سجل التحصيل", "Edit billing record") : tr("تسجيل فاتورة أو تحصيل", "Record invoice or collection")}</CardTitle>
              <CardDescription>{tr("تسجيل يدوي موثق؛ لا يوجد ربط ببوابة دفع إلكترونية في هذه المرحلة.", "Manually recorded and audited; no payment gateway is connected at this stage.")}</CardDescription>
            </div>
            <Button size="icon" variant="ghost" onClick={() => setDraft(null)} aria-label={tr("إغلاق", "Close")}><X className="size-4" /></Button>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">{tr("الكافيه", "Cafe")}
              <select className={field} value={draft.tenant_id} onChange={(e) => setDraft({ ...draft, tenant_id: e.target.value, subscription_id: "" })}>
                <option value="">{tr("اختر الكافيه", "Select cafe")}</option>
                {tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm">{tr("الاشتراك (اختياري)", "Subscription (optional)")}
              <select className={field} value={draft.subscription_id} onChange={(e) => {
                const id = e.target.value;
                const sub = subscriptions.find((row) => row.id === id);
                const snapshotPrice = Number((sub?.plan_snapshot ?? {})["price_egp"] ?? 0);
                const price = sub?.custom_price_egp ?? snapshotPrice;
                setDraft({
                  ...draft, subscription_id: id,
                  amount_egp: price > 0 ? String(price) : draft.amount_egp,
                  period_start: sub?.current_period_start?.slice(0, 10) ?? draft.period_start,
                  period_end: sub?.current_period_end?.slice(0, 10) ?? draft.period_end,
                });
              }}>
                <option value="">—</option>
                {openSubscription.map((sub) => <option key={sub.id} value={sub.id}>{sub.plan?.name_ar ?? sub.id.slice(0, 8)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm">{tr("السعر قبل الخصم (جنيه)", "Subtotal (EGP)")}
              <Input type="number" min="0" step="0.01" value={draft.amount_egp} onChange={(e) => setDraft({ ...draft, amount_egp: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("كود الخصم", "Promotion code")}
              <Input value={draft.promotion_code} disabled={!!draft.id} onChange={(e) => setDraft({ ...draft, promotion_code: e.target.value.toUpperCase() })} placeholder="WELCOME20" />
            </label>
            <label className="space-y-1 text-sm">{tr("الحالة", "Status")}
              <select className={field} value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                {Object.entries(BILLING_STATUS).map(([value, label]) => <option key={value} value={value}>{tr(label.ar, label.en)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm">{tr("طريقة التحصيل", "Payment method")}
              <select className={field} value={draft.payment_method} onChange={(e) => setDraft({ ...draft, payment_method: e.target.value })}>
                {PAYMENT_METHODS.map((method) => <option key={method.value} value={method.value}>{tr(method.ar, method.en)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm">{tr("تاريخ الاستحقاق", "Due date")}
              <Input type="date" value={draft.due_at} onChange={(e) => setDraft({ ...draft, due_at: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("بداية الفترة", "Period start")}
              <Input type="date" value={draft.period_start} onChange={(e) => setDraft({ ...draft, period_start: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("نهاية الفترة", "Period end")}
              <Input type="date" value={draft.period_end} onChange={(e) => setDraft({ ...draft, period_end: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">{tr("رقم مرجعي", "Reference")}
              <Input value={draft.reference} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">{tr("وصف", "Description")}
              <Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </label>
            <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
              <Button onClick={() => void save()} disabled={saving}><Save className="me-2 size-4" />{saving ? tr("جارٍ الحفظ...", "Saving...") : tr("حفظ الفاتورة", "Save invoice")}</Button>
              <Button variant="outline" onClick={() => setDraft(null)}>{tr("إلغاء", "Cancel")}</Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{tr("كل فاتورة أو تحصيل بيتسجل هنا، والحساب بيدخل الملخص المالي على طول.", "Every invoice and collection is recorded here and feeds the financial summary immediately.")}</p>
          <Button size="sm" onClick={openNew}><Plus className="me-1 size-4" />{tr("تسجيل فاتورة", "Record invoice")}</Button>
        </div>
      )}

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("ابحث برقم الفاتورة أو الكافيه أو المرجع...", "Search invoice, cafe or reference...")} className="ps-9" />
            </div>
            <select className={field} value={tenantFilter} onChange={(e) => setTenantFilter(e.target.value)}>
              <option value="">{tr("كل الكافيهات", "All cafes")}</option>
              {tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
            </select>
            <select className={field} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{tr("كل الحالات", "All statuses")}</option>
              {Object.entries(BILLING_STATUS).map(([value, label]) => <option key={value} value={value}>{tr(label.ar, label.en)}</option>)}
            </select>
            <div className="flex items-center gap-2">
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={tr("من تاريخ", "From date")} />
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={tr("إلى تاريخ", "To date")} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{filtered.length} {tr("فاتورة من", "of")} {records.length}</span>
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={!filtered.length}>{tr("تصدير CSV", "Export CSV")}</Button>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("رقم الفاتورة", "Invoice")}</TableHead>
                  <TableHead>{tr("الكافيه", "Cafe")}</TableHead>
                  <TableHead>{tr("الإجمالي", "Total")}</TableHead>
                  <TableHead>{tr("الحالة", "Status")}</TableHead>
                  <TableHead>{tr("الاستحقاق", "Due")}</TableHead>
                  <TableHead>{tr("التحصيل", "Paid at")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{tr("جارٍ التحميل...", "Loading...")}</TableCell></TableRow>
                  : filtered.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">{row.invoice_number}</TableCell>
                      <TableCell>{row.tenant?.name ?? tenantName(row.tenant_id)}</TableCell>
                      <TableCell className="font-semibold">{money(Number(row.amount_egp))}</TableCell>
                      <TableCell><Badge variant={row.status === "paid" ? "default" : row.status === "pending" ? "destructive" : "secondary"}>{BILLING_STATUS[row.status]?.[ar ? "ar" : "en"] ?? row.status}</Badge></TableCell>
                      <TableCell>{formatDay(row.due_at, locale)}</TableCell>
                      <TableCell>{formatDay(row.paid_at, locale)}</TableCell>
                      <TableCell><Button size="sm" variant="outline" onClick={() => openEdit(row)}><Pencil className="me-1 size-3" />{tr("تعديل", "Edit")}</Button></TableCell>
                    </TableRow>
                  ))}
                {!loading && !filtered.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{tr("لا توجد فواتير مطابقة.", "No matching invoices.")}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
