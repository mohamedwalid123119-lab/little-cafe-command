import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { buildCafePrintHtml } from "@/lib/printing";
import {
  DEFAULT_TICKET_FOOTER,
  deleteTicketSettingsRow,
  saveAutoPrintReceipt,
  useAutoPrintReceipt,
  resolveTicketSettings,
  saveTicketSettings,
  useTicketSettingsRows,
  type TicketFontSize,
  type TicketSettingsValues,
} from "@/lib/ticket-settings";

type BranchOption = { id: string; name: string; is_active?: boolean | null };

const FONT_OPTIONS: Array<{ value: TicketFontSize; ar: string; en: string }> = [
  { value: "small", ar: "صغير", en: "Small" },
  { value: "medium", ar: "متوسط", en: "Medium" },
  { value: "large", ar: "كبير", en: "Large" },
];

function valuesFrom(source: TicketSettingsValues): TicketSettingsValues {
  return {
    show_notes: source.show_notes,
    show_prices: source.show_prices,
    font_size: source.font_size,
    header_name: source.header_name ?? "",
    header_branch: source.header_branch ?? "",
    header_phone: source.header_phone ?? "",
    header_address: source.header_address ?? "",
    footer_text: source.footer_text ?? "",
  };
}

export function TicketPrintSettings({
  tenantId,
  tenantName,
  currency,
  branches,
  language,
}: {
  tenantId: string;
  tenantName: string;
  currency: string;
  branches: BranchOption[];
  language: "ar" | "en";
}) {
  const isAr = language === "ar";
  const tr = (ar: string, en: string) => (isAr ? ar : en);

  const rows = useTicketSettingsRows(tenantId);
  const rowsKey = JSON.stringify(rows);

  const [branchId, setBranchId] = useState("");
  const [values, setValues] = useState<TicketSettingsValues>(() =>
    valuesFrom(resolveTicketSettings(rows, null)),
  );
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const autoReceipt = useAutoPrintReceipt(tenantId, branchId || null);
  const [autoReceiptDraft, setAutoReceiptDraft] = useState<boolean | null>(null);
  const autoReceiptValue = autoReceiptDraft ?? autoReceipt;

  async function handleAutoReceipt(next: boolean) {
    setAutoReceiptDraft(next);
    try {
      await saveAutoPrintReceipt({ tenantId, branchId: branchId || null, enabled: next });
      toast.success(
        next
          ? tr("الفاتورة ستُطبع تلقائيًا عند التحصيل.", "The receipt will print when payment is collected.")
          : tr("الفاتورة لن تُطبع تلقائيًا.", "The receipt will not print automatically."),
      );
    } catch (error) {
      setAutoReceiptDraft(null);
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  const resolved = useMemo(
    () => resolveTicketSettings(rows, branchId || null),
    [rows, branchId],
  );

  useEffect(() => {
    setValues(valuesFrom(resolveTicketSettings(JSON.parse(rowsKey), branchId || null)));
    setMessage("");
  }, [branchId, rowsKey]);

  const dirty = useMemo(() => {
    const current = valuesFrom(resolved);
    return (Object.keys(current) as Array<keyof TicketSettingsValues>).some(
      (key) => String(current[key]) !== String(values[key]),
    );
  }, [resolved, values]);

  const previewOrder = useMemo(
    () => ({
      orderNumber: 1042,
      orderType: "dine_in",
      tableLabel: "7",
      createdAt: new Date().toISOString(),
      notes: tr("بدون سكر، كوب للخارج", "No sugar, takeaway cup"),
      subtotal: 180,
      discount: 0,
      tax: 0,
      total: 180,
      paymentMethod: "cash",
      items: [
        { name: tr("كابتشينو وسط", "Cappuccino medium"), quantity: 2, unitPrice: 60, lineTotal: 120, notes: tr("حليب خالي الدسم", "Skim milk") },
        { name: tr("كرواسون", "Croissant"), quantity: 1, unitPrice: 60, lineTotal: 60, notes: null },
      ],
    }),
    [isAr],
  );

  const previewHtml = useMemo(
    () =>
      buildCafePrintHtml({
        kind: "barista_ticket",
        cafeName: tenantName,
        currency,
        language,
        order: previewOrder,
        settings: values,
      }),
    [tenantName, currency, language, previewOrder, values],
  );

  const branchRow = branchId ? rows.find((row) => row.branch_id === branchId) : undefined;

  async function handleSave() {
    setSaving(true);
    setMessage("");
    try {
      await saveTicketSettings({
        tenantId,
        branchId: branchId || null,
        existingId: resolved.id,
        values,
      });
      setMessage(tr("تم حفظ إعدادات التذكرة.", "Ticket settings saved."));
      toast.success(tr("تم حفظ إعدادات التذكرة.", "Ticket settings saved."));
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      setMessage(tr("تعذر حفظ الإعدادات: ", "Could not save settings: ") + text);
      toast.error(text);
    } finally {
      setSaving(false);
    }
  }

  async function handleResetToDefault() {
    if (!branchRow) return;
    setSaving(true);
    try {
      await deleteTicketSettingsRow(branchRow.id);
      setMessage(tr("هذا الفرع يستخدم إعدادات الكافيه مرة أخرى.", "This branch uses the cafe settings again."));
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      setMessage(tr("تعذر الحذف: ", "Could not delete: ") + text);
    } finally {
      setSaving(false);
    }
  }

  const inputClass = "mt-1 w-full rounded-lg border px-3 py-2 text-sm";

  return (
    <section className="rounded-xl border bg-card p-4">
      <h3 className="text-lg font-bold">
        {tr("تذكرة تحضير الباريستا", "Barista preparation ticket")}
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {tr(
          "ما يطبع على الورق يبدأ من هنا. تذكرة التحضير تطبع تلقائيًا مع كل طلب جديد، والإعدادات هنا تغيّر شكلها فقط.",
          "What reaches the paper starts here. The prep ticket prints automatically with every new order; these settings only change how it looks.",
        )}
      </p>

      {branches.length > 0 && (
        <label className="mt-4 block text-sm">
          <span className="text-muted-foreground">{tr("نطاق الإعداد", "Applies to")}</span>
          <select
            className={inputClass}
            value={branchId}
            onChange={(event) => setBranchId(event.target.value)}
          >
            <option value="">{tr("كل الفروع (الافتراضي)", "All branches (default)")}</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {branchId && !branchRow && (
        <p className="mt-2 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          {tr(
            "هذا الفرع يستخدم إعدادات الكافيه الآن. الحفظ هنا ينشئ إعدادًا خاصًا به.",
            "This branch uses the cafe settings now. Saving here creates its own settings.",
          )}
        </p>
      )}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="text-muted-foreground">{tr("اسم الكافيه على التذكرة", "Cafe name on the ticket")}</span>
          <input
            className={inputClass}
            value={values.header_name}
            placeholder={tenantName}
            onChange={(event) => setValues({ ...values, header_name: event.target.value })}
          />
        </label>
        <label className="block text-sm">
          <span className="text-muted-foreground">{tr("اسم الفرع", "Branch name")}</span>
          <input
            className={inputClass}
            value={values.header_branch}
            placeholder={tr("لا يطبع سطر فرع", "No branch line")}
            onChange={(event) => setValues({ ...values, header_branch: event.target.value })}
          />
        </label>
        <label className="block text-sm">
          <span className="text-muted-foreground">{tr("الهاتف", "Phone")}</span>
          <input
            className={inputClass}
            value={values.header_phone}
            placeholder={tr("لا يطبع سطر هاتف", "No phone line")}
            onChange={(event) => setValues({ ...values, header_phone: event.target.value })}
          />
        </label>
        <label className="block text-sm">
          <span className="text-muted-foreground">{tr("العنوان", "Address")}</span>
          <input
            className={inputClass}
            value={values.header_address}
            placeholder={tr("لا يطبع سطر عنوان", "No address line")}
            onChange={(event) => setValues({ ...values, header_address: event.target.value })}
          />
        </label>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <input
            type="checkbox"
            checked={values.show_notes}
            onChange={(event) => setValues({ ...values, show_notes: event.target.checked })}
          />
          {tr("طباعة ملاحظات الأصناف والطلب", "Print item and order notes")}
        </label>
        <label className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <input
            type="checkbox"
            checked={values.show_prices}
            onChange={(event) => setValues({ ...values, show_prices: event.target.checked })}
          />
          {tr("طباعة الأسعار على تذكرة التحضير", "Print prices on the prep ticket")}
        </label>
      </div>

      <label className="mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={autoReceiptValue}
          onChange={(event) => void handleAutoReceipt(event.target.checked)}
        />
        <span>
          {tr("طباعة الفاتورة عند التحصيل", "Print the receipt when payment is collected")}
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {tr(
              "مفعّلة افتراضيًا: الورق هو السجل. لو تعذّرت الطباعة تظهر رسالة حمراء مع إعادة الطباعة.",
              "On by default: paper is the record. A failed print shows a red alert with a reprint button.",
            )}
          </span>
        </span>
      </label>

      <div className="mt-3">
        <span className="text-sm text-muted-foreground">{tr("حجم الخط", "Text size")}</span>
        <div className="mt-1 flex flex-wrap gap-2">
          {FONT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setValues({ ...values, font_size: option.value })}
              className={`rounded-lg border px-3 py-2 text-sm ${
                values.font_size === option.value ? "border-primary bg-primary/10 font-semibold" : ""
              }`}
            >
              {tr(option.ar, option.en)}
            </button>
          ))}
        </div>
      </div>

      <label className="mt-3 block text-sm">
        <span className="text-muted-foreground">{tr("نص أسفل التذكرة", "Footer text")}</span>
        <textarea
          className={`${inputClass} min-h-[64px]`}
          value={values.footer_text}
          onChange={(event) => setValues({ ...values, footer_text: event.target.value })}
          placeholder={DEFAULT_TICKET_FOOTER}
        />
        <span className="mt-1 block text-xs text-muted-foreground">
          {tr(
            "اتركه فارغًا لتذكرة بدون سطر أسفل الصفحة.",
            "Leave it empty for a ticket with no footer line.",
          )}
        </span>
      </label>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={saving || !dirty}
          onClick={handleSave}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
        >
          {saving ? tr("جارٍ الحفظ…", "Saving…") : tr("حفظ الإعدادات", "Save settings")}
        </button>
        {branchRow && (
          <button
            type="button"
            disabled={saving}
            onClick={handleResetToDefault}
            className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
          >
            {tr("استخدام إعدادات الكافيه", "Use cafe settings")}
          </button>
        )}
        {message && <span className="text-sm text-muted-foreground">{message}</span>}
      </div>

      <div className="mt-4">
        <span className="text-sm text-muted-foreground">
          {tr("معاينة التذكرة", "Ticket preview")}
        </span>
        <div className="mt-1 max-h-[600px] overflow-auto rounded-lg border bg-muted/30 p-3">
          <iframe
            title={tr("معاينة تذكرة التحضير", "Preparation ticket preview")}
            srcDoc={previewHtml}
            className="mx-auto block w-[320px] rounded bg-white shadow-sm"
            style={{ height: 560 }}
          />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {tr(
            "المعاينة على الشاشة فقط؛ الورق يطبع بعرض 80 مم.",
            "The preview is on screen only; paper prints at 80mm.",
          )}
        </p>
      </div>
    </section>
  );
}
