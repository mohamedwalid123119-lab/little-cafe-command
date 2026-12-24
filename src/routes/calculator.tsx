import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Calculator } from "lucide-react";

import { Faq, PageShell, RelatedLinks, SITE_ORIGIN, breadcrumbStructuredData, faqStructuredData } from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";

const PATH = "/calculator";
const TITLE = "حاسبة تكلفة الكوب | CAFE OS نظام كافيهات مصر";
const DESCRIPTION =
  "حاسبة تكلفة الكوب من CAFE OS، نظام كافيهات مصر: اكتب سعر كيلو البن، عدد الكوبايات في الكيلو، سعر الكوباية والتغليف، وسعر البيع، وتعرف تكلفة الكوب والربح ونسبة التكلفة. الحساب في المتصفح بدون إرسال بيانات.";

const FAQS = [
  {
    q: "الحاسبة بتحسب إيه بالظبط؟",
    a: "بتقسم سعر كيلو البن على عدد الكوبايات اللي بيطلعها الكيلو، وتضيف سعر الكوباية والتغليف، فبيطلعلك تكلفة الكوب الواحد. بعدها بتقارنها بسعر البيع عشان تشوف ربح الكوب ونسبة التكلفة.",
  },
  {
    q: "ليه النتيجة تقديرية؟",
    a: "لأنها بتحسب البن والتغليف بس. العمالة والكهرباء والإيجار والهالك مش داخلة فيها. استخدمها كمؤشر على تكلفة المشروب نفسه، مش كحساب أرباح كامل.",
  },
  {
    q: "بتخزنوا الأرقام اللي بكتبها؟",
    a: "لأ. الحساب بيحصل جوه متصفحك بس. مفيش أي رقم بيتبعت للسيرفر ولا بيتخزن عندنا، ولو عملت تحديث للصفحة الأرقام بتروح.",
  },
];

export const Route = createFileRoute("/calculator")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:site_name", content: BRAND_SEARCH },
      { property: "og:type", content: "article" },
      { property: "og:locale", content: "ar_EG" },
      { property: "og:url", content: `${SITE_ORIGIN}${PATH}` },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [{ rel: "canonical", href: `${SITE_ORIGIN}${PATH}` }],
    scripts: [
      { type: "application/ld+json", children: JSON.stringify(faqStructuredData(FAQS)) },
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("حاسبة تكلفة الكوب", PATH)) },
    ],
  }),
  component: CalculatorPage,
});

const fmt = (value: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);

const toNumber = (raw: string) => {
  const n = Number.parseFloat(raw.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))));
  return Number.isFinite(n) ? n : Number.NaN;
};

function CalculatorPage() {
  const [kgPrice, setKgPrice] = useState("");
  const [cupsPerKg, setCupsPerKg] = useState("");
  const [packCost, setPackCost] = useState("");
  const [sellPrice, setSellPrice] = useState("");

  const kg = toNumber(kgPrice);
  const cups = toNumber(cupsPerKg);
  const pack = packCost.trim() === "" ? 0 : toNumber(packCost);
  const sell = toNumber(sellPrice);

  const ready = kg > 0 && cups > 0 && Number.isFinite(pack) && pack >= 0 && sell > 0;

  const beanPerCup = ready ? kg / cups : null;
  const cupCost = ready ? beanPerCup! + pack : null;
  const profit = ready ? sell - cupCost! : null;
  const costPct = ready && sell > 0 ? (cupCost! / sell) * 100 : null;

  return (
    <PageShell
      eyebrow="الحاسبة"
      title="حاسبة تكلفة الكوب"
      intro={`${BRAND_LEGAL}: اكتب أرقامك وتعرف تكلفة الكوب والربح ونسبة التكلفة قبل ما تحدد السعر. الحساب كله في المتصفح، ومفيش أي بيانات بتتبعت ولا بتتخزن.`}
    >
      <section>
        <h2 className="mb-4 flex items-center gap-2 text-xl font-bold">
          <Calculator className="size-5 text-primary" />
          أرقامك
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">سعر كيلو البن (جنيه)</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={kgPrice}
              onChange={(event) => setKgPrice(event.target.value)}
              placeholder="مثال: 350"
              className="h-11 w-full rounded-md border bg-background px-3 text-base"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">عدد الكوبايات في الكيلو</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={cupsPerKg}
              onChange={(event) => setCupsPerKg(event.target.value)}
              placeholder="مثال: 120"
              className="h-11 w-full rounded-md border bg-background px-3 text-base"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">سعر الكوباية والتغليف للكوب (جنيه)</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={packCost}
              onChange={(event) => setPackCost(event.target.value)}
              placeholder="مثال: 2.5"
              className="h-11 w-full rounded-md border bg-background px-3 text-base"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">سعر البيع للكوب (جنيه)</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={sellPrice}
              onChange={(event) => setSellPrice(event.target.value)}
              placeholder="مثال: 25"
              className="h-11 w-full rounded-md border bg-background px-3 text-base"
            />
          </label>
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-bold">النتيجة</h2>
        {ready ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border bg-card/60 p-5">
              <p className="mb-1 text-xs text-muted-foreground">تكلفة الكوب</p>
              <p className="text-2xl font-bold">{fmt(cupCost!)}</p>
              <p className="text-xs text-muted-foreground">جنيه</p>
            </div>
            <div className="rounded-2xl border bg-card/60 p-5">
              <p className="mb-1 text-xs text-muted-foreground">ربح الكوب</p>
              <p className={`text-2xl font-bold ${profit! < 0 ? "text-red-600" : ""}`}>
                {fmt(profit!)}
              </p>
              <p className="text-xs text-muted-foreground">
                {profit! < 0 ? "جنيه، يعني بتخسر في الكوب ده" : "جنيه"}
              </p>
            </div>
            <div className="rounded-2xl border bg-card/60 p-5">
              <p className="mb-1 text-xs text-muted-foreground">نسبة التكلفة من سعر البيع</p>
              <p className="text-2xl font-bold">{fmt(costPct!)}%</p>
              <p className="text-xs text-muted-foreground">كل ما تقل، هامشك يزيد</p>
            </div>
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed p-5 text-sm text-muted-foreground">
            اكتب سعر الكيلو وعدد الكوبايات وسعر البيع (التغليف اختياري) عشان تظهر النتيجة.
          </p>
        )}

        {ready ? (
          <ul className="mt-4 space-y-1 text-xs leading-6 text-muted-foreground">
            <li>
              تكلفة البن في الكوب = {fmt(kg)} ÷ {fmt(cups)} = {fmt(beanPerCup!)} جنيه.
            </li>
            <li>
              تكلفة الكوب = تكلفة البن + التغليف ({fmt(pack)} جنيه) = {fmt(cupCost!)} جنيه.
            </li>
            <li>الربح = سعر البيع − تكلفة الكوب.</li>
          </ul>
        ) : null}

        <p className="mt-4 rounded-xl border border-amber-300/60 bg-amber-50 p-4 text-xs leading-6 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200">
          النتيجة تقديرية: بتحسب البن والتغليف بس. العمالة والكهرباء والإيجار والهالك
          مش داخلة، فاعتبرها مؤشر على تكلفة المشروب نفسه مش حساب أرباح كامل.
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/system", label: "السيستم كله إيه" },
          { to: "/features/inventory", label: "المخزون والتكلفة في النظام" },
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/works-with", label: "بيشتغل مع إيه" },
        ]}
      />
    </PageShell>
  );
}
