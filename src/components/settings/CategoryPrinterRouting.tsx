import { useEffect, useMemo, useState } from "react";
import { Printer, Route } from "lucide-react";

type Category = { id: string; name: string };
type PrinterProfile = { id: string; name: string; enabled: boolean };
type AssignmentMap = Record<string, string>;

const PRINTERS_KEY = "cafe-os-printer-settings-v1";
const ASSIGNMENTS_KEY = "cafe-os-category-printer-routing-v1";

// Tobacco/shisha preparation workflows are intentionally not configurable here.
function isEligibleCategory(name: string) {
  const normalized = name.normalize("NFKC").toLocaleLowerCase();
  return !/(شيش|ارجيل|أرجيل|معسل|تبغ|دخان|shisha|hookah|tobacco)/i.test(normalized);
}

export function CategoryPrinterRouting({
  tenantId,
  categories,
  language = "ar",
}: {
  tenantId: string;
  categories: Category[];
  language?: "ar" | "en";
}) {
  const isAr = language === "ar";
  const tr = (ar: string, en: string) => isAr ? ar : en;
  const [printers, setPrinters] = useState<PrinterProfile[]>([]);
  const [assignments, setAssignments] = useState<AssignmentMap>({});
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    try {
      const rawPrinters = localStorage.getItem(`${PRINTERS_KEY}:${tenantId}`);
      const rawAssignments = localStorage.getItem(`${ASSIGNMENTS_KEY}:${tenantId}`);
      const parsedPrinters = rawPrinters ? JSON.parse(rawPrinters) : [];
      const parsedAssignments = rawAssignments ? JSON.parse(rawAssignments) : {};
      setPrinters(Array.isArray(parsedPrinters) ? parsedPrinters : []);
      setAssignments(parsedAssignments && typeof parsedAssignments === "object" && !Array.isArray(parsedAssignments) ? parsedAssignments : {});
    } catch {
      setPrinters([]);
      setAssignments({});
    }
    setLoaded(true);
  }, [tenantId]);

  const eligibleCategories = useMemo(
    () => categories.filter((category) => isEligibleCategory(category.name)),
    [categories],
  );
  const enabledPrinters = printers.filter((printer) => printer.enabled && printer.name.trim());

  function updateAssignment(categoryId: string, printerId: string) {
    const next = { ...assignments };
    if (printerId) next[categoryId] = printerId;
    else delete next[categoryId];
    setAssignments(next);
    try {
      localStorage.setItem(`${ASSIGNMENTS_KEY}:${tenantId}`, JSON.stringify(next));
      setMessage(tr("تم حفظ اختيار الطابعة لهذا القسم على هذا الجهاز.", "Department printer preference saved on this device."));
    } catch {
      setMessage(tr("تعذر حفظ الاختيار في هذا المتصفح.", "Could not save this preference in this browser."));
    }
  }

  if (!loaded) return null;

  return (
    <section dir={isAr ? "rtl" : "ltr"} className="space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <Route className="size-5 text-primary" />
        <div>
          <h3 className="text-lg font-black">{tr("تحديد طابعة لكل قسم", "Assign a Printer to Each Category")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {tr("اختر الطابعة الافتراضية التي تريد ربطها بكل قسم من أقسام المنتجات.", "Choose the default printer preference for each product category.") }
          </p>
        </div>
      </div>

      {message && <p role="status" className="rounded-lg bg-muted p-3 text-sm">{message}</p>}

      {enabledPrinters.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {tr("أضف طابعة وفعّلها أولاً من إعدادات الطابعات، ثم ارجع لتحديد طابعة الأقسام.", "Add and enable a printer in Printer Settings first, then return to assign category printers.")}
        </p>
      ) : eligibleCategories.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {tr("لا توجد أقسام منتجات متاحة للربط حاليًا.", "There are no eligible product categories to configure yet.")}
        </p>
      ) : (
        <div className="space-y-2">
          {eligibleCategories.map((category) => (
            <label key={category.id} className="flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="font-semibold">{category.name}</span>
              <span className="flex items-center gap-2 sm:min-w-72">
                <Printer className="size-4 shrink-0 text-muted-foreground" />
                <select
                  value={assignments[category.id] ?? ""}
                  onChange={(event) => updateAssignment(category.id, event.target.value)}
                  className="w-full rounded-lg border bg-background p-2.5 text-sm"
                >
                  <option value="">{tr("بدون طابعة محددة", "No printer assigned")}</option>
                  {enabledPrinters.map((printer) => (
                    <option key={printer.id} value={printer.id}>{printer.name}</option>
                  ))}
                </select>
              </span>
            </label>
          ))}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        {tr("الإعدادات محفوظة محليًا على الجهاز والمتصفح. هذا يحدد تفضيل القسم فقط؛ اختيار الطابعة الفعلية تلقائيًا يحتاج إلى ربط برنامج الطباعة المحلي.", "Preferences are stored locally in this browser. This records the category preference; automatic physical-printer selection requires a local print bridge.")}
      </p>
    </section>
  );
}
