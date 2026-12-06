import { useEffect, useMemo, useState } from "react";
import { Plus, Printer, Trash2 } from "lucide-react";

type PrinterRole = "cashier" | "barista" | "reports" | "all";
type ConnectionType = "usb" | "bluetooth" | "wifi" | "lan";
type PaperWidth = "58" | "80";
type PrinterProfile = {
  id: string;
  name: string;
  role: PrinterRole;
  connection: ConnectionType;
  address: string;
  paperWidth: PaperWidth;
  copies: number;
  enabled: boolean;
  autoReceipt: boolean;
  autoBarista: boolean;
  autoShiftReport: boolean;
  retryOnFailure: boolean;
};

const STORAGE_PREFIX = "cafe-os-printer-settings-v1";

function makePrinter(): PrinterProfile {
  return {
    id: crypto.randomUUID(),
    name: "",
    role: "cashier",
    connection: "usb",
    address: "",
    paperWidth: "80",
    copies: 1,
    enabled: true,
    autoReceipt: true,
    autoBarista: false,
    autoShiftReport: false,
    retryOnFailure: true,
  };
}

function readProfiles(tenantId: string): PrinterProfile[] {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}:${tenantId}`);
    if (!raw) return [];
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function testDocument(name: string, width: PaperWidth) {
  const pageWidth = width === "58" ? "58mm" : "80mm";
  const contentWidth = width === "58" ? "52mm" : "74mm";
  const win = window.open("", "_blank", "width=420,height=600");
  if (!win) return false;
  win.document.open();
  win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>اختبار الطابعة</title><style>@page{size:${pageWidth} auto;margin:3mm}*{box-sizing:border-box}body{width:${contentWidth};margin:0 auto;font:13px/1.7 Arial,sans-serif;color:#111;text-align:center}h2{font-size:17px;margin:8px 0}hr{border:0;border-top:1px dashed #333;margin:12px 0}.ok{font-weight:bold;font-size:15px}</style></head><body><h2>CAFE OS</h2><p>اختبار إعدادات الطابعة</p><p class="ok">${name.replace(/[&<>"']/g, "")}</p><hr><p>تم إنشاء صفحة الاختبار بنجاح</p><p>مقاس الورق: ${width}mm</p><p>Arabic / English 123</p><hr><small>CAFE OS Printer Test</small><script>window.addEventListener("load",()=>window.print())</script></body></html>`);
  win.document.close();
  // Do not rely on an inline load listener: some browsers execute document.write
  // before the listener is attached, leaving an apparently blank test tab.
  win.focus();
  win.setTimeout(() => {
    try { win.print(); } catch { /* The test page remains visible for manual printing. */ }
  }, 350);
  return true;
}

export function PrinterSettings({ tenantId, language = "ar" }: { tenantId: string; language?: "ar" | "en" }) {
  const isAr = language === "ar";
  const tr = (ar: string, en: string) => isAr ? ar : en;
  const [profiles, setProfiles] = useState<PrinterProfile[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setProfiles(readProfiles(tenantId));
    setLoaded(true);
  }, [tenantId]);

  const enabledCount = useMemo(() => profiles.filter((printer) => printer.enabled).length, [profiles]);

  function save(next: PrinterProfile[]) {
    setProfiles(next);
    try {
      localStorage.setItem(`${STORAGE_PREFIX}:${tenantId}`, JSON.stringify(next));
      setMessage(tr("تم حفظ إعدادات الطابعات على هذا الجهاز والمتصفح.", "Printer settings saved on this device and browser."));
    } catch {
      setMessage(tr("تعذر حفظ الإعدادات في هذا المتصفح.", "Could not save settings in this browser."));
    }
  }

  function update(id: string, patch: Partial<PrinterProfile>) {
    save(profiles.map((printer) => printer.id === id ? { ...printer, ...patch } : printer));
  }

  function addPrinter() {
    save([...profiles, makePrinter()]);
  }

  function removePrinter(id: string) {
    save(profiles.filter((printer) => printer.id !== id));
  }

  function testPrinter(printer: PrinterProfile) {
    if (!printer.name.trim()) {
      setMessage(tr("اكتب اسم الطابعة أولاً.", "Enter a printer name first."));
      return;
    }
    const opened = testDocument(printer.name, printer.paperWidth);
    setMessage(opened
      ? tr("تم فتح نافذة اختبار الطباعة. اختر الطابعة الفعلية من نافذة المتصفح.", "Print test opened. Select the physical printer in the browser print dialog.")
      : tr("المتصفح منع نافذة الاختبار. اسمح بالنوافذ المنبثقة ثم أعد المحاولة.", "The browser blocked the test window. Allow pop-ups and try again."));
  }

  if (!loaded) return null;

  const connectionLabel: Record<ConnectionType, string> = {
    usb: "USB",
    bluetooth: "Bluetooth",
    wifi: "Wi-Fi",
    lan: "LAN / Ethernet",
  };
  const roleLabel: Record<PrinterRole, string> = {
    cashier: tr("الكاشير", "Cashier"),
    barista: tr("الباريستا", "Barista"),
    reports: tr("التقارير", "Reports"),
    all: tr("كل المهام", "All tasks"),
  };

  return (
    <section dir={isAr ? "rtl" : "ltr"} className="space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Printer className="size-5 text-primary" />
            <h3 className="text-lg font-black">{tr("إعدادات الطابعات", "Printer Settings")}</h3>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {tr("أضف أي عدد من الطابعات وحدد وظيفة كل واحدة وقواعد الطباعة الخاصة بها.", "Add any number of printers and configure each printer's role and print rules.")}
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-muted px-3 py-1">{profiles.length} {tr("طابعة", "printers")}</span>
          <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-emerald-700 dark:text-emerald-300">{enabledCount} {tr("مفعلة", "enabled")}</span>
        </div>
      </div>

      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
        <p className="font-bold">{tr("معلومة اتصال مهمة", "Important connection note")}</p>
        <p className="mt-1 text-muted-foreground">
          {tr("هذه الصفحة تحفظ ملفات تعريف الطابعات على الجهاز الحالي. اختيار USB أو Bluetooth أو Wi-Fi أو LAN لا ينشئ اتصالاً فعلياً وحده. الاختبار يفتح نافذة طباعة المتصفح؛ الطباعة التلقائية الصامتة والاتصال المباشر يحتاجان برنامج ربط محلي متوافقاً مع موديل الطابعة.", "Profiles are stored on this device. Selecting USB, Bluetooth, Wi-Fi or LAN does not establish a hardware connection by itself. Test printing uses the browser print dialog; silent automatic printing and direct device communication require a local print bridge compatible with the printer model.")}
        </p>
      </div>

      {message && <p role="status" className="rounded-lg bg-muted p-3 text-sm">{message}</p>}

      {profiles.length === 0 && (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <Printer className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-3 font-semibold">{tr("لم تتم إضافة طابعات بعد", "No printers added yet")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("ابدأ بإضافة طابعة الكاشير أو طابعة الباريستا.", "Start by adding a cashier or barista printer.")}</p>
        </div>
      )}

      <div className="space-y-3">
        {profiles.map((printer, index) => (
          <article key={printer.id} className="rounded-xl border bg-background p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary"><Printer className="size-4" /></span>
                <div>
                  <p className="font-bold">{printer.name.trim() || tr(`طابعة جديدة ${index + 1}`, `New printer ${index + 1}`)}</p>
                  <p className="text-xs text-muted-foreground">{roleLabel[printer.role]} · {connectionLabel[printer.connection]}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={printer.enabled} onChange={(e) => update(printer.id, { enabled: e.target.checked })} />
                  {tr("مفعلة", "Enabled")}
                </label>
                <button type="button" onClick={() => removePrinter(printer.id)} className="rounded-lg border p-2 text-destructive" aria-label={tr("حذف الطابعة", "Remove printer")}><Trash2 className="size-4" /></button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="text-sm font-medium">{tr("اسم الطابعة", "Printer name")}
                <input value={printer.name} onChange={(e) => update(printer.id, { name: e.target.value })} maxLength={80} placeholder={tr("مثال: طابعة الكاشير", "e.g. Cashier printer")} className="mt-1 w-full rounded-lg border bg-card p-2.5" />
              </label>
              <label className="text-sm font-medium">{tr("وظيفة الطابعة", "Printer role")}
                <select value={printer.role} onChange={(e) => update(printer.id, { role: e.target.value as PrinterRole })} className="mt-1 w-full rounded-lg border bg-card p-2.5">
                  <option value="cashier">{roleLabel.cashier}</option><option value="barista">{roleLabel.barista}</option><option value="reports">{roleLabel.reports}</option><option value="all">{roleLabel.all}</option>
                </select>
              </label>
              <label className="text-sm font-medium">{tr("نوع الاتصال", "Connection type")}
                <select value={printer.connection} onChange={(e) => update(printer.id, { connection: e.target.value as ConnectionType })} className="mt-1 w-full rounded-lg border bg-card p-2.5">
                  <option value="usb">USB</option><option value="bluetooth">Bluetooth</option><option value="wifi">Wi-Fi</option><option value="lan">LAN / Ethernet</option>
                </select>
              </label>
              <label className="text-sm font-medium">{printer.connection === "lan" || printer.connection === "wifi" ? tr("عنوان الشبكة / IP (اختياري)", "Network address / IP (optional)") : tr("معرّف الجهاز (اختياري)", "Device identifier (optional)")}
                <input value={printer.address} onChange={(e) => update(printer.id, { address: e.target.value })} maxLength={160} placeholder={printer.connection === "lan" || printer.connection === "wifi" ? "192.168.1.100" : tr("اسم أو موديل الجهاز", "Device name or model")} className="mt-1 w-full rounded-lg border bg-card p-2.5" />
              </label>
              <label className="text-sm font-medium">{tr("مقاس الورق", "Paper width")}
                <select value={printer.paperWidth} onChange={(e) => update(printer.id, { paperWidth: e.target.value as PaperWidth })} className="mt-1 w-full rounded-lg border bg-card p-2.5"><option value="58">58mm</option><option value="80">80mm</option></select>
              </label>
              <label className="text-sm font-medium">{tr("عدد النسخ", "Copies")}
                <input type="number" min="1" max="5" value={printer.copies} onChange={(e) => update(printer.id, { copies: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })} className="mt-1 w-full rounded-lg border bg-card p-2.5" />
              </label>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <label className="flex items-center gap-2 rounded-lg bg-muted/40 p-3 text-sm"><input type="checkbox" checked={printer.autoReceipt} onChange={(e) => update(printer.id, { autoReceipt: e.target.checked })} />{tr("فاتورة تلقائية بعد التحصيل", "Auto receipt after payment")}</label>
              <label className="flex items-center gap-2 rounded-lg bg-muted/40 p-3 text-sm"><input type="checkbox" checked={printer.autoBarista} onChange={(e) => update(printer.id, { autoBarista: e.target.checked })} />{tr("تذكرة عند إرسال الطلب للباريستا", "Ticket when sent to barista")}</label>
              <label className="flex items-center gap-2 rounded-lg bg-muted/40 p-3 text-sm"><input type="checkbox" checked={printer.autoShiftReport} onChange={(e) => update(printer.id, { autoShiftReport: e.target.checked })} />{tr("تقرير عند إغلاق الوردية", "Report when shift closes")}</label>
              <label className="flex items-center gap-2 rounded-lg bg-muted/40 p-3 text-sm"><input type="checkbox" checked={printer.retryOnFailure} onChange={(e) => update(printer.id, { retryOnFailure: e.target.checked })} />{tr("السماح بإعادة المحاولة عند الفشل (يتطلب برنامج الربط)", "Retry on failure (requires print bridge)")}</label>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <p className="text-xs text-muted-foreground">{tr("حالة الملف: محفوظ محلياً · الاتصال الفعلي غير مفحوص", "Profile: saved locally · hardware connection not verified")}</p>
              <button type="button" onClick={() => testPrinter(printer)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground"><Printer className="size-4" />{tr("اختبار الطباعة", "Test print")}</button>
            </div>
          </article>
        ))}
      </div>

      <button type="button" onClick={addPrinter} className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-primary/50 p-3 font-bold text-primary hover:bg-primary/5">
        <Plus className="size-4" />{tr("إضافة طابعة جديدة", "Add another printer")}
      </button>
      <p className="text-xs text-muted-foreground">{tr("ملاحظة: الإعدادات الحالية خاصة بهذا الجهاز والمتصفح؛ يلزم ضبط كل جهاز كاشير أو باريستا على حدة. خيارات الطباعة التلقائية محفوظة كسياسة إعداد، لكنها لن تعمل بصمت حتى ربط برنامج الطباعة المحلي.", "Note: settings are device/browser-specific and must be configured on each cashier or barista device. Automatic print preferences are saved, but silent printing will not run until a local print bridge is integrated.")}</p>
    </section>
  );
}
