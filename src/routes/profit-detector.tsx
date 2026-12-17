import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Check, Coffee, Copy, MessageCircle, RotateCcw } from "lucide-react";

/* -------------------------------------------------------------------------
 * ⚠️  رقم الواتساب الوحيد في الصفحة — عدّل السطر اللي تحت ده بس.
 * نفس الرقم المنشور على صفحة الدخول (/auth) لزر واتساب CAFE OS.
 * ---------------------------------------------------------------------- */
const CONTACT_WHATSAPP_E164 = "+201060286674";

const WHATSAPP_NUMBER = CONTACT_WHATSAPP_E164.replace(/\D/g, "");
const APP_SIGNUP_PATH = "/auth";
const DAYS_PER_MONTH = 30;
const DEFAULT_CUPS_PER_DAY = 25;

export const Route = createFileRoute("/profit-detector")({
  head: () => ({
    meta: [
      { title: "حاسبة مكسب المنيو — CAFE OS" },
      {
        name: "description",
        content:
          "منيو كافيه جاهز بأسعار السوق: عدّل سعر وتكلفة أي صنف وشوف هامشه وترتيب أصنافك من الأقل ربحية. مجانية ومن غير تسجيل.",
      },
      { property: "og:title", content: "كام تكلفة الكوباية عندك بالظبط؟ — CAFE OS" },
      {
        property: "og:description",
        content: "منيو جاهز، تعدّل أسعاره بضغطة، وتشوف مكسبك من كل صنف على طول.",
      },
      { property: "og:type", content: "website" },
    ],
  }),
  component: ProfitDetectorPage,
});

type MenuSeed = {
  id: string;
  name: string;
  price: number;
  cost: number;
};

/* أسعار وتكاليف تقديرية لسوق كافيه متوسط في الجيزة/أكتوبر. كل رقم قابل للتعديل. */
const MENU_SEED: MenuSeed[] = [
  { id: "espresso", name: "إسبريسو", price: 40, cost: 8 },
  { id: "double-espresso", name: "دوبل إسبريسو", price: 50, cost: 13 },
  { id: "americano", name: "أمريكانو", price: 50, cost: 9 },
  { id: "turkish", name: "قهوة تركي", price: 30, cost: 6 },
  { id: "latte", name: "لاتيه", price: 70, cost: 20 },
  { id: "cappuccino", name: "كابوتشينو", price: 65, cost: 18 },
  { id: "flat-white", name: "فلات وايت", price: 75, cost: 22 },
  { id: "mocha", name: "موكا", price: 80, cost: 26 },
  { id: "iced-latte", name: "آيس لاتيه", price: 75, cost: 22 },
  { id: "hot-chocolate", name: "هوت شوكليت", price: 70, cost: 20 },
  { id: "sahlab", name: "سحلب", price: 55, cost: 15 },
  { id: "tea", name: "شاي", price: 20, cost: 3 },
  { id: "mint-tea", name: "شاي بالنعناع", price: 25, cost: 5 },
  { id: "orange", name: "عصير برتقال", price: 55, cost: 24 },
  { id: "lemon-mint", name: "ليمون بالنعناع", price: 45, cost: 13 },
  { id: "soft-drink", name: "مشروب غازي", price: 30, cost: 14 },
];

type MenuRow = {
  id: string;
  name: string;
  price: string;
  cost: string;
  selected: boolean;
};

function seedRows(): MenuRow[] {
  return MENU_SEED.map((item) => ({
    id: item.id,
    name: item.name,
    price: String(item.price),
    cost: String(item.cost),
    selected: true,
  }));
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function toLatinDigits(value: string) {
  return value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)));
}

function num(value: string) {
  const cleaned = toLatinDigits(value).replace(/[^\d.]/g, "");
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

const formatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const money = (value: number) => `${formatter.format(Math.round(value * 10) / 10)} ج.م`;

type RowMath = {
  id: string;
  name: string;
  price: number;
  cost: number;
  margin: number;
  marginPercent: number;
  selected: boolean;
};

function computeRow(row: MenuRow): RowMath {
  const price = num(row.price);
  const cost = num(row.cost);
  const margin = price - cost;
  const marginPercent = price > 0 ? (margin / price) * 100 : 0;
  return { id: row.id, name: row.name, price, cost, margin, marginPercent, selected: row.selected };
}

function ProfitDetectorPage() {
  const [rows, setRows] = useState<MenuRow[]>(seedRows);
  const [cupsPerDay, setCupsPerDay] = useState(String(DEFAULT_CUPS_PER_DAY));
  const [copied, setCopied] = useState(false);

  const maths = useMemo(() => rows.map(computeRow), [rows]);
  const chosen = useMemo(() => maths.filter((item) => item.selected), [maths]);
  const ranked = useMemo(
    () => [...chosen].sort((a, b) => a.marginPercent - b.marginPercent),
    [chosen],
  );

  const totals = useMemo(() => {
    const cups = num(cupsPerDay);
    return chosen.reduce(
      (acc, item) => ({
        cost: acc.cost + item.cost,
        margin: acc.margin + item.margin,
        monthly: acc.monthly + item.margin * cups * DAYS_PER_MONTH,
      }),
      { cost: 0, margin: 0, monthly: 0 },
    );
  }, [chosen, cupsPerDay]);

  function toggle(id: string) {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, selected: !row.selected } : row)),
    );
  }

  function edit(id: string, field: "price" | "cost", value: string) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  }

  function reset() {
    setRows(seedRows());
    setCupsPerDay(String(DEFAULT_CUPS_PER_DAY));
  }

  const weakest = ranked.slice(0, 3);

  const summaryText = [
    "تحليل منيو كافيهي — حاسبة CAFE OS",
    `عدد الأصناف: ${chosen.length}`,
    ...ranked.map(
      (item, index) =>
        `${index + 1}. ${item.name}: سعر ${money(item.price)} | تكلفة ${money(item.cost)} | هامش ${money(item.margin)} (${Math.round(item.marginPercent)}%)`,
    ),
    `إجمالي هامش المنيو في الشهر: ${money(totals.monthly)}`,
    `التقدير على ${formatter.format(num(cupsPerDay))} كوباية لكل صنف في اليوم، ${DAYS_PER_MONTH} يوم.`,
    "الأرقام تقديرية على أساس اللي إنت دخّلته، مش حساب لصافي الربح.",
  ].join("\n");

  const whatsappText = [
    "أهلاً CAFE OS،",
    "ده تحليل منيو كافيهي:",
    `عدد الأصناف: ${chosen.length}`,
    ...weakest.map(
      (item) =>
        `${item.name}: هامش ${money(item.margin)} (${Math.round(item.marginPercent)}%) من سعر ${money(item.price)}`,
    ),
    `إجمالي هامش المنيو في الشهر: ${money(totals.monthly)}`,
    "عايز أعرف أكتر عن النظام.",
  ].join("\n");

  const whatsappHref = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(whatsappText)}`;

  async function copySummary() {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  }

  return (
    <main dir="rtl" className="min-h-screen bg-[#faf4e8] text-[#2a1a10]">
      <div className="mx-auto w-full max-w-md px-4 pb-16 pt-5">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-xl bg-[#2a1a10] text-[#f0cf82]">
              <Coffee className="size-5" aria-hidden="true" />
            </span>
            <span className="text-[15px] font-extrabold tracking-tight">
              CAFE OS
              <span className="block text-[10px] font-semibold tracking-[2px] text-[#8a7355]">
                حاسبة المكسب
              </span>
            </span>
          </div>
          <a
            href={APP_SIGNUP_PATH}
            className="rounded-full border border-[#dcc9a4] bg-white px-3 py-1.5 text-[12px] font-bold text-[#5a4632]"
          >
            دخول
          </a>
        </header>

        {chosen.length > 0 ? (
          <div className="sticky top-0 z-40 -mx-4 mt-3 flex items-center justify-between border-y border-[#e8dcc4] bg-[#faf4e8]/95 px-4 py-2 backdrop-blur">
            <span className="text-[11px] font-bold text-[#8a7355]">هامش المنيو في الشهر</span>
            <span className="text-[14px] font-extrabold tabular-nums text-[#2a1a10]">
              {money(totals.monthly)}
            </span>
          </div>
        ) : null}

        <section className="mt-6">
          <p className="text-[11px] font-bold uppercase tracking-[2px] text-[#a8873f]">
            منيو جاهز · مجانية · من غير تسجيل
          </p>
          <h1 className="mt-2 text-[27px] font-extrabold leading-[1.25]">
            كام تكلفة الكوباية عندك بالظبط؟
          </h1>
          <p className="mt-2 text-[14px] leading-relaxed text-[#6b5a48]">
            المنيو جاهز بأسعار السوق. شيل الأصناف اللي مش عندك، عدّل السعر أو التكلفة، وشوف مكسبك
            على طول.
          </p>
        </section>

        <section className="mt-5">
          <div className="flex items-baseline justify-between px-1">
            <h2 className="text-[13px] font-extrabold text-[#5a4632]">المنيو</h2>
            <span className="text-[11.5px] font-semibold text-[#8a7355]">
              {chosen.length} من {rows.length} صنف
            </span>
          </div>
          <p className="mt-1 px-1 text-[11.5px] leading-relaxed text-[#7d6a52]">
            الأسعار والتكاليف تقديرية — تقدر تعدّل أي رقم.
          </p>

          <ul className="mt-2 space-y-2">
            {rows.map((row, index) => {
              const item = maths[index];
              if (!item) return null;
              return (
                <MenuRowCard key={row.id} row={row} math={item} onToggle={toggle} onEdit={edit} />
              );
            })}
          </ul>

          <button
            type="button"
            onClick={reset}
            className="mt-2 flex items-center gap-1.5 px-1 text-[11.5px] font-semibold text-[#8a7355] underline decoration-[#c9b28a] underline-offset-4"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            رجّع الأسعار الافتراضية
          </button>
        </section>

        {chosen.length > 0 ? (
          <>
            <section className="mt-5 rounded-2xl border border-[#dcc9a4] bg-white p-4">
              <h2 className="text-[13px] font-extrabold text-[#5a4632]">إجمالي المنيو</h2>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <TotalCell label="تكلفة الأصناف" value={money(totals.cost)} />
                <TotalCell label="هامش المنيو" value={money(totals.margin)} strong />
                <TotalCell label="الشهر" value={money(totals.monthly)} strong />
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-[#8a7355]">
                التكلفة والهامش لكوباية واحدة من كل صنف.
              </p>

              <div className="mt-3 flex items-center justify-between rounded-xl bg-[#fbf5e8] px-3 py-2">
                <label htmlFor="cups" className="text-[12px] font-bold text-[#5a4632]">
                  كوبايات في اليوم لكل صنف
                </label>
                <input
                  id="cups"
                  type="text"
                  inputMode="numeric"
                  value={cupsPerDay}
                  onChange={(event) => setCupsPerDay(event.target.value)}
                  className="h-9 w-16 rounded-lg border border-[#e3d5bb] bg-white text-center text-[15px] font-bold tabular-nums text-[#2a1a10] outline-none focus:border-[#b8862f]"
                />
              </div>
            </section>

            <section className="mt-5">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="text-[13px] font-extrabold text-[#5a4632]">ترتيب الأصناف</h2>
                <span className="text-[11px] font-semibold text-[#8a7355]">الأقل ربحية الأول</span>
              </div>
              <ol className="mt-2 space-y-1.5">
                {ranked.map((item, index) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-2.5 rounded-xl border border-[#e8dcc4] bg-white px-3 py-2"
                  >
                    <span className="w-4 text-[11px] font-bold tabular-nums text-[#a89274]">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-bold">{item.name}</span>
                      <span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-[#f0e6d2]">
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: `${Math.max(4, Math.min(100, item.marginPercent))}%`,
                            backgroundColor:
                              item.marginPercent < 50
                                ? "#c2410c"
                                : item.marginPercent < 70
                                  ? "#c9a227"
                                  : "#3f7d4e",
                          }}
                        />
                      </span>
                    </span>
                    <span className="shrink-0 text-left">
                      <span className="block text-[12.5px] font-extrabold tabular-nums">
                        {money(item.margin)}
                      </span>
                      <span className="block text-[10.5px] font-semibold tabular-nums text-[#8a7355]">
                        {Math.round(item.marginPercent)}%
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-[12px] leading-relaxed text-[#7d6a52]">
                الأرقام تقديرية على أساس اللي إنت دخّلته، مش حساب لصافي الربح.
              </p>
            </section>

            <section className="mt-4">
              <div className="rounded-2xl bg-[#2a1a10] p-4 text-[#f7ecd6] shadow-lg shadow-[#2a1a10]/20">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold tracking-[2px] text-[#f0cf82]">
                    نتيجة المنيو
                  </span>
                  <span className="text-[11px] font-semibold text-[#c9b28a]">CAFE OS</span>
                </div>

                <p className="mt-3 text-[11px] font-semibold text-[#c9b28a]">
                  أقل {weakest.length} أصناف في الهامش
                </p>
                <ul className="mt-1.5 space-y-1.5">
                  {weakest.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-baseline justify-between gap-3 border-b border-white/10 pb-1.5 last:border-0"
                    >
                      <span className="text-[13px] font-bold text-[#f7ecd6]">{item.name}</span>
                      <span className="text-[12px] tabular-nums text-[#d8c6a4]">
                        {money(item.margin)} · {Math.round(item.marginPercent)}%
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="mt-3 flex items-end justify-between border-t border-[#f0cf82]/30 pt-3">
                  <span className="text-[12px] font-semibold text-[#d8c6a4]">
                    هامش المنيو في الشهر
                  </span>
                  <span className="text-[20px] font-extrabold tabular-nums text-[#f0cf82]">
                    {money(totals.monthly)}
                  </span>
                </div>
                <p className="mt-2 text-[10px] text-[#a89274]">
                  تقدير على أساس أرقامك إنت. مش صافي ربح.
                </p>
              </div>

              <button
                type="button"
                onClick={copySummary}
                className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#dcc9a4] bg-white text-[13px] font-bold text-[#5a4632]"
              >
                {copied ? (
                  <>
                    <Check className="size-4 text-[#3f7d4e]" aria-hidden="true" />
                    اتنسخت
                  </>
                ) : (
                  <>
                    <Copy className="size-4" aria-hidden="true" />
                    انسخ التحليل
                  </>
                )}
              </button>
            </section>
          </>
        ) : (
          <p className="mt-5 rounded-2xl border border-dashed border-[#dcc9a4] bg-white/60 px-4 py-6 text-center text-[13px] font-semibold text-[#7d6a52]">
            اختار الأصناف اللي عندك من فوق عشان تطلع النتيجة.
          </p>
        )}

        <section className="mt-6">
          <a
            href={whatsappHref}
            target="_blank"
            rel="noreferrer"
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#25d366] text-[15px] font-extrabold text-white shadow-lg shadow-[#25d366]/30"
          >
            <MessageCircle className="size-5" aria-hidden="true" />
            ابعتلي تحليل منيوك
          </a>
          <p className="mt-2 text-center text-[11px] text-[#7d6a52]">
            هيفتح واتساب ورسالة فيها أرقامك جاهزة.
          </p>
        </section>

        <section className="mt-5 rounded-2xl border border-[#dcc9a4] bg-[#fffaf0] p-4">
          <h2 className="text-[15px] font-extrabold">جرّب CAFE OS ٧ أيام</h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[#5a4632]">
            الحساب اللي فوق بتعمله بإيدك. في CAFE OS التكلفة بتتحسب لوحدها من فواتير المخزون
            والريسبيات، وتعرف كل يوم مكسبك الحقيقي من كل صنف.
          </p>
          <a
            href={APP_SIGNUP_PATH}
            className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#2a1a10] text-[14px] font-extrabold text-[#f7ecd6]"
          >
            اعمل حساب كافيهك
            <ArrowLeft className="size-4" aria-hidden="true" />
          </a>
        </section>

        <footer className="mt-8 text-center text-[11px] leading-relaxed text-[#8a7355]">
          CAFE OS — من تأسيس وتطوير شركة Eagle Group
        </footer>
      </div>
    </main>
  );
}

function MenuRowCard({
  row,
  math,
  onToggle,
  onEdit,
}: {
  row: MenuRow;
  math: RowMath;
  onToggle: (id: string) => void;
  onEdit: (id: string, field: "price" | "cost", value: string) => void;
}) {
  const weak = math.selected && math.marginPercent < 50;

  return (
    <li
      className={`rounded-xl border px-2.5 py-2 transition-colors ${
        row.selected ? "border-[#c9a227] bg-white" : "border-[#e8dcc4] bg-white/50"
      }`}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onToggle(row.id)}
          aria-pressed={row.selected}
          aria-label={`${row.selected ? "شيل" : "ضيف"} ${row.name}`}
          className="flex min-w-0 flex-1 items-center gap-2 text-right"
        >
          <span
            className={`flex size-5 shrink-0 items-center justify-center rounded-md border ${
              row.selected
                ? "border-[#2a1a10] bg-[#2a1a10] text-[#f0cf82]"
                : "border-[#c9b28a] bg-white"
            }`}
          >
            {row.selected ? <Check className="size-3.5" aria-hidden="true" /> : null}
          </span>
          <span className="min-w-0">
            <span
              className={`block truncate text-[13.5px] font-bold ${
                row.selected ? "text-[#2a1a10]" : "text-[#8a7355]"
              }`}
            >
              {row.name}
            </span>
            <span
              className={`block text-[11px] font-semibold tabular-nums ${
                weak ? "text-[#b3261e]" : row.selected ? "text-[#8a7355]" : "text-[#b6a488]"
              }`}
            >
              هامش {money(math.margin)} · {Math.round(math.marginPercent)}%
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-end gap-1.5">
          <MiniField
            id={`price-${row.id}`}
            label="سعر"
            value={row.price}
            onChange={(value) => onEdit(row.id, "price", value)}
          />
          <MiniField
            id={`cost-${row.id}`}
            label="تكلفة"
            value={row.cost}
            onChange={(value) => onEdit(row.id, "cost", value)}
          />
        </div>
      </div>
    </li>
  );
}

function MiniField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <span className="block">
      <label htmlFor={id} className="block text-center text-[9.5px] font-bold text-[#a89274]">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-[52px] rounded-lg border border-[#e3d5bb] bg-[#fffdf8] text-center text-[13.5px] font-bold tabular-nums text-[#2a1a10] outline-none focus:border-[#b8862f] focus:ring-2 focus:ring-[#c9a227]/25"
      />
    </span>
  );
}

function TotalCell({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-xl bg-[#fbf5e8] px-1.5 py-2">
      <p className="text-[10.5px] font-semibold text-[#7d6a52]">{label}</p>
      <p
        className={`mt-0.5 text-[13px] tabular-nums ${
          strong ? "font-extrabold text-[#2a1a10]" : "font-bold text-[#5a4632]"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
