import { createFileRoute, Link } from "@tanstack/react-router";

import { Faq, PageShell, RelatedLinks, SITE_ORIGIN, breadcrumbStructuredData, faqStructuredData } from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

const PATH = "/compare-foodics";
const TITLE = "CAFE OS ولا Foodics؟ مقارنة للكافيه المصري | نظام كافيهات مصر";
const DESCRIPTION =
  "مقارنة CAFE OS، نظام كافيهات مصر، و Foodics لكافيه في مصر: أسعار فودكس المنشورة على صفحتهم الرسمية، اللي ظاهر في صفحاتهم عن الشيشة، وإيه اللي CAFE OS بيعمله في الباقة الواحدة — بمصادر.";

const FOODICS_SOURCE = "https://www.foodics.com/foodics-pricing-egypt/";
const FOODICS_OVERVIEW = "https://www.foodics.com/";

const ROWS: { topic: string; cafeOs: string; foodics: string }[] = [
  {
    topic: "السعر الشهري",
    cafeOs: "1,500 جنيه شهريًا، باقة واحدة.",
    foodics:
      "الباقة الأساسية 2,848.95 جنيه/شهر بفوترة سنوية، و3,019.89 جنيه/شهر بفوترة ربع سنوية. الباقة المتقدمة 3,733.67 جنيه/شهر بفوترة سنوية، و3,957.69 جنيه/شهر بفوترة ربع سنوية.",
  },
  {
    topic: "الباقات",
    cafeOs: "باقة واحدة فيها كل المميزات — مفيش مميزات مقفولة.",
    foodics: "باقتين منشورتين على صفحتهم: Basic وAdvanced، والفرق بينهم في مميزات محددة.",
  },
  {
    topic: "العملة والمحاسبة",
    cafeOs: "بالجنيه المصري من الأول، وواجهة ومطبوعات بالعربي.",
    foodics: "الأسعار المنشورة لمصر بالجنيه، والنظام متعدد الدول واللغات.",
  },
  {
    topic: "الشيشة",
    cafeOs: "قسم شيشة ثابت: أي صنف شيشة بيروح على شاشة وطابعة الصنايعي، وبيسجل في فاتورة الجست مع باقي الأصناف.",
    foodics:
      "مش ظاهر في صفحاتهم المنشورة إن في قسم شيشة أو إدارة لكافيه شيشة. الصفحة اللي بنقرأ منها هي صفحة الأسعار وصفحة تعريف النظام.",
  },
  {
    topic: "العمل بدون إنترنت",
    cafeOs: "الكاشير بيكمل يبيع والنت قاطع، وبيزامن أول ما يرجع، مع قائمة تعارضات لو الكميات اختلفت.",
    foodics: "صفحتهم بتذكر نظام كاشير سحابي؛ تفاصيل العمل بدون إنترنت مش موضحة في الصفحة اللي قرأناها.",
  },
  {
    topic: "التجربة",
    cafeOs: "٧ أيام تجربة على كافيهك قبل الدفع.",
    foodics: "التجربة والتواصل بيتم من خلال فريقهم — راجع صفحتهم للتفاصيل الحالية.",
  },
];

const FAQS = [
  {
    q: "CAFE OS أرخص من Foodics؟",
    a: "على الأرقام المنشورة على صفحة أسعار فودكس في مصر: الباقة الأساسية عندهم 2,848.95 جنيه في الشهر بفوترة سنوية، وCAFE OS بـ1,500 جنيه في الشهر بكل المميزات. يعني أقل من نص أرخص باقة عندهم — بس قارن انت بنفسك من صفحتهم الرسمية قبل أي قرار.",
  },
  {
    q: "Foodics بيدير الشيشة؟",
    a: "مش ظاهر في الصفحات اللي قرأناها إن عندهم قسم شيشة. مش معناها إنهم مش بيدعموها — معناها إنها مش مذكورة في اللي قرأناه. الأنسب تسألهم مباشرة لو الشيشة أساسية في كافيهك.",
  },
  {
    q: "CAFE OS مناسب لكافيه كبير زي اللي فودكس بيخدمه؟",
    a: "CAFE OS معمول لكافيهات في مصر: كاشير وطاولات وشيشة ومخزون وتكلفة وتقارير وورديات. لو كافيهك محتاج سلاسل فروع كثيرة أو تكاملات مطاعم كبيرة، اسألنا الأول نتأكد إن اللي عندنا يغطي شغلك.",
  },
];

export const Route = createFileRoute("/compare-foodics")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("مقارنة Foodics", PATH)) },
    ],
  }),
  loader: async () => loadCafeReviews(),
  component: CompareFoodicsPage,
});

function CompareFoodicsPage() {
  return (
    <PageShell
      eyebrow="مقارنة"
      title="CAFE OS ولا Foodics؟"
      intro={`${BRAND_LEGAL}. المقارنة دي على حقائق منشورة على صفحات فودكس الرسمية، واللينك جنب كل رقم. مفيش أي كلام عنهم مش موثق، واللي مش متأكدين منه بنكتبه كسؤال.`}
    >
      <ReviewsTeaser reviews={Route.useLoaderData()} />
      <section>
        <h2 className="mb-3 text-xl font-bold">الأرقام المنشورة</h2>
        <p className="mb-4 text-sm leading-8 text-muted-foreground">
          من صفحة أسعار فودكس في مصر:{" "}
          <a href={FOODICS_SOURCE} dir="ltr" className="font-medium underline underline-offset-4">
            {FOODICS_SOURCE}
          </a>
          . الأرقام دي بتاعتهم وممكن تتغير في أي وقت، راجعها عندهم قبل أي قرار.
        </p>
        <div className="overflow-x-auto rounded-2xl border">
          <table className="w-full text-right text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="p-3 font-semibold">الموضوع</th>
                <th className="p-3 font-semibold">CAFE OS</th>
                <th className="p-3 font-semibold">Foodics</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.topic} className="border-t align-top">
                  <td className="p-3 font-semibold">{row.topic}</td>
                  <td className="p-3 leading-7 text-muted-foreground">{row.cafeOs}</td>
                  <td className="p-3 leading-7 text-muted-foreground">{row.foodics}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إيه اللي مش بنعرفه عنهم؟</h2>
        <ul className="space-y-2 text-sm leading-7 text-muted-foreground">
          <li>
            هل في قسم شيشة عندهم؟ مش مذكور في الصفحات اللي قرأناها —{" "}
            <a href={FOODICS_OVERVIEW} dir="ltr" className="underline underline-offset-4">
              راجع صفحتهم
            </a>{" "}
            أو اسألهم.
          </li>
          <li>تفاصيل العمل بدون إنترنت عندهم مش موضحة في الصفحة اللي قرأناها.</li>
          <li>أي ميزة تانية شوفتها في عرضهم — اسألهم عليها مباشرة.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">CAFE OS في سطر</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          باقة واحدة بكل المميزات بـ1,500 جنيه شهري، تجربة ٧ أيام، واجهة
          ومطبوعات بالعربي وحساب بالجنيه، قسم شيشة وشاشة صنايعي، منيو QR، وشغل
          بدون إنترنت.{" "}
          <Link to="/pricing" className="font-semibold text-primary underline underline-offset-4">
            صفحة الأسعار
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/compare-loyverse", label: "CAFE OS ولا Loyverse؟" },
          { to: "/foodics-alternative-shisha", label: "بديل فودكس للكافيهات اللي فيها شيشة" },
          { to: "/system", label: "سيستم إدارة كافيهات في مصر" },
          { to: "/features", label: "كل مميزات النظام" },
        ]}
      />
    </PageShell>
  );
}
