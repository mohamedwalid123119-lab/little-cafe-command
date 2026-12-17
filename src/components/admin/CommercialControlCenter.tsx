import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { Activity, BookOpenCheck, FileText, Plus, RefreshCw, Save, Pencil } from "lucide-react";

type Tenant = { id: string; name: string };
type Plan = { id: string; name_ar: string };
type Promotion = {
  id: string; code: string; name: string; description: string | null;
  discount_type: "percent" | "fixed"; discount_value: number;
  starts_at: string | null; ends_at: string | null; max_redemptions: number | null;
  redemption_count: number; plan_id: string | null; is_active: boolean;
};
type BillingRecord = {
  id: string; invoice_number: string; tenant_id: string; subscription_id: string | null;
  amount_egp: number; subtotal_egp: number; discount_amount_egp: number; promotion_id: string | null; status: "pending" | "paid" | "void" | "refunded";
  payment_method: string | null; reference: string | null; description: string | null;
  period_start: string | null; period_end: string | null; due_at: string | null; paid_at: string | null;
  created_at: string; tenant: { name: string } | null;
};
type Feature = { id: string; feature_key: string; label_ar: string; description: string | null; category: string; is_active: boolean; sort_order: number };
type SubscriptionOption = { id: string; tenant_id: string; custom_price_egp: number | null; current_period_start: string | null; current_period_end: string | null; plan_snapshot: Record<string, unknown> | null; plan: { name_ar: string } | null };
type Expense = { id: string; expense_date: string; category: string; description: string; vendor: string | null; amount_egp: number; payment_method: string | null; reference: string | null; is_recurring: boolean; created_at: string };
type FinancialSummary = { collected: number; outstanding: number; overdue: number; refunded: number; expenses: number; net_recorded: number; invoice_count: number; expense_count: number };
type Props = { ar: boolean; locale: string; money: (value: number) => string; tenants: Tenant[]; plans: Plan[]; onFeaturesChanged?: () => void };

const field = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const statusLabel: Record<string, string> = { pending: "مستحقة", paid: "مدفوعة", void: "ملغاة", refunded: "مستردة" };

export function CommercialControlCenter({ ar, locale, money, tenants, plans, onFeaturesChanged }: Props) {
  const tr = (a: string, e: string) => ar ? a : e;
  const [section, setSection] = useState<"billing" | "features">("billing");
  const [billing, setBilling] = useState<BillingRecord[]>([]);
  const [features, setFeatures] = useState<Feature[]>([]);
  const [subscriptionOptions, setSubscriptionOptions] = useState<SubscriptionOption[]>([]);
  const [financialSummary, setFinancialSummary] = useState<FinancialSummary | null>(null);
  const [reportPeriod, setReportPeriod] = useState("30");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [billingDraft, setBillingDraft] = useState({ id: "", tenant_id: "", subscription_id: "", amount_egp: "", promotion_code: "", status: "pending", payment_method: "cash", reference: "", description: "", period_start: "", period_end: "", due_at: "" });
  const [featureDraft, setFeatureDraft] = useState({ id: "", feature_key: "", label_ar: "", description: "", category: "general", is_active: true, sort_order: "0" });

  async function load(period = reportPeriod) {
    setLoading(true); setError("");
    const now = new Date();
    const from = period === "all" ? undefined : new Date(now.getTime() - Number(period) * 86400000).toISOString();
    const [b, f, s, summaryResult] = await Promise.all([
      supabase.from("platform_billing_records").select("id,invoice_number,tenant_id,subscription_id,amount_egp,subtotal_egp,discount_amount_egp,promotion_id,status,payment_method,reference,description,period_start,period_end,due_at,paid_at,created_at,tenant:tenants(name)").order("created_at", { ascending: false }).limit(1000),
      supabase.from("platform_feature_catalog").select("*").order("sort_order").limit(500),
      supabase.from("subscriptions").select("id,tenant_id,custom_price_egp,current_period_start,current_period_end,plan_snapshot,plan:subscription_plans(name_ar)").order("created_at", { ascending: false }).limit(1000),
      supabase.rpc("platform_admin_financial_summary", { _from: from, _to: now.toISOString() }),
    ]);
    const first = b.error ?? f.error ?? s.error ?? summaryResult.error;
    if (first) setError(first.message);
    else { setBilling((b.data ?? []) as unknown as BillingRecord[]); setFeatures((f.data ?? []) as Feature[]); setSubscriptionOptions((s.data ?? []) as unknown as SubscriptionOption[]); setFinancialSummary((summaryResult.data ?? null) as unknown as FinancialSummary); }
    setLoading(false);
  }
  useEffect(() => { void load(); }, []);

  const totals = financialSummary ?? { collected: 0, outstanding: 0, overdue: 0, refunded: 0, expenses: 0, net_recorded: 0, invoice_count: 0, expense_count: 0 };

  function iso(value: string) { return value ? new Date(value + "T12:00:00").toISOString() : null; }
  function date(value: string | null) { return value ? new Date(value).toLocaleDateString(locale) : "—"; }
  function dateOnly(value: string) { return value ? new Date(value + "T12:00:00").toLocaleDateString(locale) : "—"; }
  function clearMessages() { setError(""); setSuccess(""); }

  async function saveBilling() {
    clearMessages();
    if (!billingDraft.tenant_id || !billingDraft.amount_egp || Number(billingDraft.amount_egp) < 0) { setError(tr("اختر كافيه وأدخل مبلغًا صحيحًا.","Choose a cafe and enter a valid amount.")); return; }
    setSaving(true);
    const { error: err } = await supabase.rpc("platform_admin_record_billing", {
      _record_id: billingDraft.id || null, _tenant_id: billingDraft.tenant_id,
      _subscription_id: billingDraft.subscription_id || null, _amount_egp: Number(billingDraft.amount_egp),
      _status: billingDraft.status, _payment_method: billingDraft.payment_method || null,
      _promotion_code: billingDraft.id ? null : (billingDraft.promotion_code || null),
      _reference: billingDraft.reference, _description: billingDraft.description,
      _period_start: iso(billingDraft.period_start), _period_end: iso(billingDraft.period_end), _due_at: iso(billingDraft.due_at),
    });
    setSaving(false);
    if (err) setError(err.message);
    else { setBillingDraft({ id:"",tenant_id:"",subscription_id:"",amount_egp:"",promotion_code:"",status:"pending",payment_method:"cash",reference:"",description:"",period_start:"",period_end:"",due_at:"" }); setSuccess(tr("تم حفظ سجل الفاتورة.","Billing record saved.")); await load(); }
  }
  function editBilling(row: BillingRecord) {
    setBillingDraft({ id:row.id,tenant_id:row.tenant_id,subscription_id:row.subscription_id ?? "",amount_egp:String(row.subtotal_egp ?? row.amount_egp),promotion_code:"",status:row.status,payment_method:row.payment_method ?? "cash",reference:row.reference ?? "",description:row.description ?? "",period_start:row.period_start?.slice(0,10) ?? "",period_end:row.period_end?.slice(0,10) ?? "",due_at:row.due_at?.slice(0,10) ?? "" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function saveFeature() {
    clearMessages();
    if (!featureDraft.feature_key.trim() || !featureDraft.label_ar.trim()) { setError(tr("أدخل مفتاح الميزة واسمها.","Enter a feature key and label.")); return; }
    setSaving(true);
    const { error: err } = await supabase.rpc("platform_admin_upsert_feature", {
      _feature_id: featureDraft.id || null, _feature_key: featureDraft.feature_key,
      _label_ar: featureDraft.label_ar, _description: featureDraft.description,
      _category: featureDraft.category, _is_active: featureDraft.is_active,
      _sort_order: Number(featureDraft.sort_order),
    });
    setSaving(false);
    if (err) setError(err.message);
    else { setFeatureDraft({id:"",feature_key:"",label_ar:"",description:"",category:"general",is_active:true,sort_order:"0"}); setSuccess(tr("تم حفظ الميزة في الكتالوج.","Feature saved to catalog.")); await load(); onFeaturesChanged?.(); }
  }

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-bold">{tr("المركز التجاري والمالي","Commercial & billing center")}</h2><p className="text-sm text-muted-foreground">{tr("فواتير المنصة والتحصيل والمصروفات والعروض وكتالوج الميزات.","Platform invoices, collections, expenses, promotions and feature catalog.")}</p></div>
      <div className="flex items-center gap-2"><select value={reportPeriod} onChange={e=>{setReportPeriod(e.target.value);void load(e.target.value);}} className={field}><option value="30">{tr("آخر 30 يومًا","Last 30 days")}</option><option value="90">{tr("آخر 90 يومًا","Last 90 days")}</option><option value="365">{tr("آخر سنة","Last year")}</option><option value="all">{tr("كل الفترات","All time")}</option></select><Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? "me-2 size-4 animate-spin" : "me-2 size-4"} />{tr("تحديث","Refresh")}</Button></div>
    </div>
    {error && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}
    {success && <div role="status" className="rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-700 dark:text-emerald-300">{success}</div>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{tr("المتحصل فعليًا","Collected (recorded)")}</p><p className="mt-2 text-2xl font-bold">{money(totals.collected)}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{tr("مستحقات معلقة","Outstanding")}</p><p className="mt-2 text-2xl font-bold">{money(totals.outstanding)}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{tr("متأخرات","Overdue")}</p><p className="mt-2 text-2xl font-bold">{money(totals.overdue)}</p></CardContent></Card>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button variant={section==="billing"?"default":"outline"} onClick={()=>setSection("billing")}><FileText className="me-2 size-4"/>{tr("الفواتير والتحصيل","Invoices & collections")}</Button>
      <Button variant={section==="features"?"default":"outline"} onClick={()=>setSection("features")}><BookOpenCheck className="me-2 size-4"/>{tr("كتالوج الميزات","Feature catalog")}</Button>
    </div>

    {section==="billing" && <>
      <Card>
        <CardHeader><CardTitle>{billingDraft.id ? tr("تعديل سجل التحصيل","Edit billing record") : tr("تسجيل فاتورة أو تحصيل","Record invoice or collection")}</CardTitle><CardDescription>{tr("تسجيل يدوي موثق؛ لا يوجد ربط ببوابة دفع إلكترونية في هذه المرحلة.","Manually recorded and audited; no payment gateway is connected at this stage.")}</CardDescription></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-sm">{tr("الكافيه","Cafe")}<select className={field} value={billingDraft.tenant_id} onChange={e=>setBillingDraft({...billingDraft,tenant_id:e.target.value,subscription_id:""})}><option value="">{tr("اختر الكافيه","Select cafe")}</option>{tenants.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="space-y-1 text-sm">{tr("الاشتراك (اختياري)","Subscription (optional)")}<select className={field} value={billingDraft.subscription_id} onChange={e=>{const id=e.target.value;const sub=subscriptionOptions.find(s=>s.id===id);const snapshotPrice=Number(sub?.plan_snapshot?.price_egp ?? 0);const price=sub?.custom_price_egp ?? snapshotPrice;setBillingDraft({...billingDraft,subscription_id:id,amount_egp:price>0?String(price):billingDraft.amount_egp,period_start:sub?.current_period_start?.slice(0,10)??billingDraft.period_start,period_end:sub?.current_period_end?.slice(0,10)??billingDraft.period_end});}}><option value="">—</option>{subscriptionOptions.filter(s=>s.tenant_id===billingDraft.tenant_id).map(s=><option key={s.id} value={s.id}>{s.plan?.name_ar ?? s.id.slice(0,8)} · {s.id.slice(0,8)}</option>)}</select></label>
          <label className="space-y-1 text-sm">{tr("السعر قبل الخصم (جنيه)","Subtotal (EGP)")}<Input type="number" min="0" step="0.01" value={billingDraft.amount_egp} onChange={e=>setBillingDraft({...billingDraft,amount_egp:e.target.value})}/></label>
          <label className="space-y-1 text-sm">{tr("كود الخصم","Promotion code")}<Input value={billingDraft.promotion_code} disabled={!!billingDraft.id} onChange={e=>setBillingDraft({...billingDraft,promotion_code:e.target.value.toUpperCase()})} placeholder="WELCOME20"/><span className="text-xs text-muted-foreground">{billingDraft.id ? tr("الكوبون المثبت لا يتغير بعد إصدار الفاتورة.","Applied promotion is locked after invoice creation.") : tr("اختياري؛ سيتم التحقق من الصلاحية والحدود تلقائيًا.","Optional; validity and usage limits are checked automatically.")}</span></label>
          <label className="space-y-1 text-sm">{tr("الحالة","Status")}<select className={field} value={billingDraft.status} onChange={e=>setBillingDraft({...billingDraft,status:e.target.value})}><option value="pending">مستحقة</option><option value="paid">مدفوعة</option><option value="void">ملغاة</option><option value="refunded">مستردة</option></select></label>
          <label className="space-y-1 text-sm">{tr("طريقة التحصيل","Payment method")}<select className={field} value={billingDraft.payment_method} onChange={e=>setBillingDraft({...billingDraft,payment_method:e.target.value})}><option value="cash">نقدي</option><option value="bank_transfer">تحويل بنكي</option><option value="wallet">محفظة</option><option value="card">بطاقة</option><option value="other">أخرى</option></select></label>
          <label className="space-y-1 text-sm">{tr("تاريخ الاستحقاق","Due date")}<Input type="date" value={billingDraft.due_at} onChange={e=>setBillingDraft({...billingDraft,due_at:e.target.value})}/></label>
          <label className="space-y-1 text-sm">{tr("بداية الفترة","Period start")}<Input type="date" value={billingDraft.period_start} onChange={e=>setBillingDraft({...billingDraft,period_start:e.target.value})}/></label>
          <label className="space-y-1 text-sm">{tr("نهاية الفترة","Period end")}<Input type="date" value={billingDraft.period_end} onChange={e=>setBillingDraft({...billingDraft,period_end:e.target.value})}/></label>
          <label className="space-y-1 text-sm">{tr("رقم مرجعي","Reference")}<Input value={billingDraft.reference} onChange={e=>setBillingDraft({...billingDraft,reference:e.target.value})}/></label>
          <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">{tr("وصف","Description")}<Input value={billingDraft.description} onChange={e=>setBillingDraft({...billingDraft,description:e.target.value})}/></label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4"><Button onClick={()=>void saveBilling()} disabled={saving}><Save className="me-2 size-4"/>{saving?tr("جارٍ الحفظ...","Saving..."):tr("حفظ الفاتورة","Save invoice")}</Button>{billingDraft.id && <Button variant="outline" onClick={()=>setBillingDraft({id:"",tenant_id:"",subscription_id:"",amount_egp:"",promotion_code:"",status:"pending",payment_method:"cash",reference:"",description:"",period_start:"",period_end:"",due_at:""})}>{tr("إلغاء التعديل","Cancel edit")}</Button>}</div>
        </CardContent>
      </Card>
      <Card><CardHeader><CardTitle>{tr("سجل فواتير المنصة","Platform invoice ledger")}</CardTitle></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>{tr("رقم الفاتورة","Invoice")}</TableHead><TableHead>{tr("الكافيه","Cafe")}</TableHead><TableHead>{tr("قبل الخصم","Subtotal")}</TableHead><TableHead>{tr("الخصم","Discount")}</TableHead><TableHead>{tr("الإجمالي","Total")}</TableHead><TableHead>{tr("الحالة","Status")}</TableHead><TableHead>{tr("الاستحقاق","Due")}</TableHead><TableHead>{tr("التحصيل","Paid at")}</TableHead><TableHead/></TableRow></TableHeader><TableBody>{billing.map(row=><TableRow key={row.id}><TableCell className="font-mono text-xs">{row.invoice_number}</TableCell><TableCell>{row.tenant?.name ?? tenants.find(t=>t.id===row.tenant_id)?.name ?? "—"}</TableCell><TableCell>{money(Number(row.subtotal_egp ?? row.amount_egp))}</TableCell><TableCell>{money(Number(row.discount_amount_egp ?? 0))}{row.promotion_id ? <p className="text-xs text-muted-foreground">{tr("خصم مطبق","Discount applied")}</p> : null}</TableCell><TableCell className="font-semibold">{money(Number(row.amount_egp))}</TableCell><TableCell><Badge variant={row.status==="paid"?"default":row.status==="pending"?"destructive":"secondary"}>{tr(statusLabel[row.status],row.status)}</Badge></TableCell><TableCell>{date(row.due_at)}</TableCell><TableCell>{date(row.paid_at)}</TableCell><TableCell><Button size="sm" variant="outline" onClick={()=>editBilling(row)}><Pencil className="me-1 size-3"/>{tr("تعديل","Edit")}</Button></TableCell></TableRow>)}{!billing.length && <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground">{tr("لا توجد فواتير مسجلة.","No invoices recorded.")}</TableCell></TableRow>}</TableBody></Table></div></CardContent></Card>
    </>}

    {section==="features" && <>
      <Card><CardHeader><CardTitle>{featureDraft.id?tr("تعديل ميزة","Edit feature"):tr("إضافة ميزة للكتالوج","Add feature to catalog")}</CardTitle><CardDescription>{tr("إيقاف الميزة يحافظ على سجلاتها ولا يحذفها. تفعيل الميزات داخل كل باقة وربطها بقيود التطبيق يجري على مراحل.","Deactivation preserves the feature record. Plan assignment is available in the plan editor; module-by-module runtime enforcement remains a separate integration step.")}</CardDescription></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-sm">{tr("مفتاح تقني ثابت","Stable feature key")}<Input value={featureDraft.feature_key} disabled={!!featureDraft.id} onChange={e=>setFeatureDraft({...featureDraft,feature_key:e.target.value.toLowerCase().replace(/[^a-z0-9_]/g,"_")})} placeholder="advanced_kitchen"/><span className="text-xs text-muted-foreground">{tr("بعد إنشاء الميزة يتغير الاسم الظاهر فقط حتى لا تنكسر الباقات أو قيود التشغيل.","After creation, only the display label can change so plan entitlements and runtime checks remain stable.")}</span></label>
          <label className="space-y-1 text-sm">{tr("الاسم بالعربية","Arabic label")}<Input value={featureDraft.label_ar} onChange={e=>setFeatureDraft({...featureDraft,label_ar:e.target.value})}/></label>
          <label className="space-y-1 text-sm">{tr("التصنيف","Category")}<Input value={featureDraft.category} onChange={e=>setFeatureDraft({...featureDraft,category:e.target.value})}/></label>
          <label className="space-y-1 text-sm">{tr("ترتيب العرض","Sort order")}<Input type="number" value={featureDraft.sort_order} onChange={e=>setFeatureDraft({...featureDraft,sort_order:e.target.value})}/></label>
          <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">{tr("الوصف","Description")}<Input value={featureDraft.description} onChange={e=>setFeatureDraft({...featureDraft,description:e.target.value})}/></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={featureDraft.is_active} onChange={e=>setFeatureDraft({...featureDraft,is_active:e.target.checked})}/>{tr("الميزة متاحة للاستخدام","Feature enabled")}</label>
          <div className="sm:col-span-2 lg:col-span-4"><Button onClick={()=>void saveFeature()} disabled={saving}><Save className="me-2 size-4"/>{tr("حفظ الميزة","Save feature")}</Button></div>
        </CardContent>
      </Card>
      <Card><CardHeader><CardTitle>{tr("كتالوج ميزات المنصة","Platform feature catalog")}</CardTitle></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Key</TableHead><TableHead>{tr("الميزة","Feature")}</TableHead><TableHead>{tr("التصنيف","Category")}</TableHead><TableHead>{tr("الحالة","Status")}</TableHead><TableHead/></TableRow></TableHeader><TableBody>{features.map(f=><TableRow key={f.id}><TableCell className="font-mono text-xs">{f.feature_key}</TableCell><TableCell>{f.label_ar}<p className="text-xs text-muted-foreground">{f.description}</p></TableCell><TableCell>{f.category}</TableCell><TableCell><Badge variant={f.is_active?"default":"secondary"}>{f.is_active?tr("نشطة","Active"):tr("متوقفة","Disabled")}</Badge></TableCell><TableCell><Button size="sm" variant="outline" onClick={()=>setFeatureDraft({id:f.id,feature_key:f.feature_key,label_ar:f.label_ar,description:f.description??"",category:f.category,is_active:f.is_active,sort_order:String(f.sort_order)})}>{tr("تعديل","Edit")}</Button></TableCell></TableRow>)}</TableBody></Table></div></CardContent></Card>
    </>}
    {loading && <p className="text-center text-xs text-muted-foreground">{tr("جارٍ تحديث البيانات...","Refreshing data...")}</p>}
    <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-muted-foreground"><Activity className="me-1 inline size-3"/>{tr("تنبيه: أرقام التحصيل هنا تعكس سجلات المنصة التي تم تسجيلها يدويًا، وليست تكاملًا آليًا مع بوابة دفع أو كشفًا مصرفيًا.","Note: collection figures reflect manually recorded platform billing entries, not an automated payment gateway or bank statement.")}</div>
  </div>;
}
