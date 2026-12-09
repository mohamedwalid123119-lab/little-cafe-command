import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { buildCafePrintHtml } from "@/lib/printing";
import {
  DEFAULT_TICKET_FOOTER,
  ReceiptIdentityNeedsMigrationError,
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
    logo_data_url: source.logo_data_url ?? "",
    qr_target_url: source.qr_target_url ?? "",
    instagram_handle: source.instagram_handle ?? "",
  };
}

/**
 * Shrinks a chosen logo before it is stored: at most 400px on the long side and
 * well under 300KB, so the row stays small and the paper still prints sharp.
 */
async function logoDataUrlFromFile(file: File): Promise<string> {
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image failed"));
    img.src = raw;
  });
  const scale = Math.min(1, 400 / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas unavailable");
  context.drawImage(image, 0, 0, width, height);
  // PNG keeps a cut-out logo clean; JPEG keeps a photo small.
  const png = file.type === "image/png";
  const first = canvas.toDataURL(png ? "image/png" : "image/jpeg", 0.85);
  return first.length > 300_000 ? canvas.toDataURL("image/jpeg", 0.7) : first;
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
  const [previewKind, setPreviewKind] = useState<"receipt" | "barista_ticket">("receipt");
  const [logoBusy, setLogoBusy] = useState(false);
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
        kind: previewKind,
        cafeName: tenantName,
        currency,
        language,
        order: previewOrder,
        settings: values,
      }),
    [tenantName, currency, language, previewOrder, previewKind, values],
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
      if (error instanceof ReceiptIdentityNeedsMigrationError) {
        const pending = tr(
          "اتحفظ باقي الإعدادات. هوية الفاتورة (اللوجو والكود وإنستجرام) مستنية تحديث قاعدة البيانات، ومحتاجة موافقة المالك الأول.",
          "The rest of the settings saved. Receipt identity (logo, QR, Instagram) is waiting on a database update that needs the owner's approval first.",
        );
        setMessage(pending);
        toast.error(pending);
        return;
      }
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

  async function handleLogoPick(file: File | null | undefined) {
    if (!file) return;
    setLogoBusy(true);
    try {
      const dataUrl = await logoDataUrlFromFile(file);
      setValues((current) => ({ ...current, logo_data_url: dataUrl }));
    } catch (error) {
      toast.error(
        tr("الصورة دي مش مقروءة. جرّب صورة PNG أو JPG.", "That image could not be read. Try a PNG or JPG.") +
          (error instanceof Error ? " " + error.message : ""),
      );
    } finally {
      setLogoBusy(false);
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
          <span className="text-muted-foreground">{tr("رقم واتساب / تليفون", "WhatsApp / phone")}</span>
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

      <div className="mt-4 rounded-xl border border-dashed p-3">
        <h4 className="text-sm font-bold">{tr("هوية الفاتورة (كلها اختيارية)", "Receipt identity (all optional)")}</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr(
            "اللي تسيبه فاضي مش هيطبع خالص: لا إطار فاضي، لا صورة ناقصة، ولا رقم وهمي.",
            "Anything left empty prints nothing at all: no empty frame, no missing image, no made-up number.",
          )}
        </p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="block text-sm sm:col-span-2">
            <span className="text-muted-foreground">{tr("لوجو الكافيه", "Cafe logo")}</span>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              {values.logo_data_url ? (
                <img
                  src={values.logo_data_url}
                  alt=""
                  className="h-16 w-16 rounded border bg-white object-contain p-1"
                />
              ) : (
                <span className="flex h-16 w-16 items-center justify-center rounded border bg-muted/40 text-xs text-muted-foreground">
                  {tr("بدون", "None")}
                </span>
              )}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={logoBusy}
                className="text-xs"
                onChange={(event) => {
                  void handleLogoPick(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              {values.logo_data_url && (
                <button
                  type="button"
                  onClick={() => setValues({ ...values, logo_data_url: "" })}
                  className="rounded-lg border px-3 py-1.5 text-xs"
                >
                  {tr("إزالة اللوجو", "Remove logo")}
                </button>
              )}
            </div>
            <span className="mt-1 block text-xs text-muted-foreground">
              {tr(
                "من غير لوجو، اسم الكافيه يطبع لوحده في وسط الفاتورة.",
                "With no logo, the cafe name prints alone, centered.",
              )}
            </span>
          </div>
          <label className="block text-sm">
            <span className="text-muted-foreground">{tr("إنستجرام", "Instagram")}</span>
            <input
              className={inputClass}
              value={values.instagram_handle}
              placeholder={tr("مثال: @littlecafe أو رابط الحساب", "e.g. @littlecafe or the profile link")}
              onChange={(event) => setValues({ ...values, instagram_handle: event.target.value })}
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">{tr("رابط الكود (QR)", "QR code link")}</span>
            <input
              className={inputClass}
              value={values.qr_target_url}
              placeholder={tr("مثال: https://instagram.com/littlecafe", "e.g. https://instagram.com/littlecafe")}
              onChange={(event) => setValues({ ...values, qr_target_url: event.target.value })}
            />
            <span className="mt-1 block text-xs text-muted-foreground">
              {tr(
                "المكان اللي الكود هيوصّله: منيو أو صفحة تقييم. سيبه فاضي ومفيش كود هيطبع.",
                "Where the code takes the customer: a menu or review page. Leave it empty and no code prints.",
              )}
            </span>
          </label>
        </div>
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
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">
            {tr("معاينة", "Preview")}
          </span>
          <button
            type="button"
            onClick={() => setPreviewKind("receipt")}
            className={`rounded-lg border px-3 py-1.5 text-xs ${
              previewKind === "receipt" ? "border-primary bg-primary/10 font-semibold" : ""
            }`}
          >
            {tr("فاتورة مبيعات", "Sales receipt")}
          </button>
          <button
            type="button"
            onClick={() => setPreviewKind("barista_ticket")}
            className={`rounded-lg border px-3 py-1.5 text-xs ${
              previewKind === "barista_ticket" ? "border-primary bg-primary/10 font-semibold" : ""
            }`}
          >
            {tr("تذكرة التحضير", "Prep ticket")}
          </button>
        </div>
        <div className="mt-2 max-h-[680px] overflow-auto rounded-lg border bg-muted/30 p-3">
          <iframe
            title={tr("معاينة الورق", "Paper preview")}
            srcDoc={previewHtml}
            className={`mx-auto block rounded bg-white shadow-sm ${
              previewKind === "receipt" ? "w-[460px]" : "w-[320px]"
            }`}
            style={{ height: 640 }}
          />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {tr(
            "المعاينة على الشاشة فقط؛ تذكرة التحضير تطبع بعرض 80 مم والفاتورة بعرض 120 مم.",
            "The preview is on screen only; the prep ticket prints at 80mm and the receipt at 120mm.",
          )}
        </p>
      </div>
    </section>
  );
}
