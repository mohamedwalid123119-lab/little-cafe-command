import { createFileRoute, Link } from "@tanstack/react-router";

import { Faq, PageShell, RelatedLinks, SITE_ORIGIN, breadcrumbStructuredData, faqStructuredData } from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

const PATH = "/compare-loyverse";
const TITLE = "CAFE OS ولا Loyverse؟ مقارنة لكافيه في مصر | نظام كافيهات مصر";
const DESCRIPTION =
  "مقارنة CAFE OS، نظام كافيهات مصر، و Loyverse: لوي فيرس مجاني بأد-أونز مدفوعة بالدولار لكل فرع، وCAFE OS باقة واحدة بالجنيه فيها كل المميزات. الأرقام من صفحتهم الرسمية بمصدر.";

const LOYVERSE_SOURCE = "https://www.loyverse.com/pricing";

const ROWS: { topic: string; cafeOs: string; loyverse: string }[] = [
  {
    topic: "طريقة السعر",
    cafeOs: "باقة واحدة: 1,500 جنيه شهري، أو 3,500 / 3 شهور، أو 6,000 / 6 شهور، أو 10,000 سنوي.",
    loyverse:
      "الأساسي مجاني، ومميزات معينة أد-أونز مدفوعة لكل فرع: سجل مبيعات غير محدود 7 دولار/شهر (70 دولار/سنة)، إدارة موظفين 25 دولار/شهر (250 دولار/سنة)، مخزون متقدم 25 دولار/شهر (250 دولار/سنة).",
  },
  {
    topic: "العملة",
    cafeOs: "جنيه مصري.",
    loyverse: "الأسعار المنشورة بالدولار، وغير شامل الضرايب.",
  },
  {
    topic: "اللغة والواجهة",
    cafeOs: "واجهة ومطبوعات بالعربي، ومنيو QR عربي للجست.",
    loyverse: "النظام متعدد اللغات؛ الصفحة اللي قرأناها بالإنجليزي.",
  },
  {
    topic: "الشيشة",
    cafeOs: "قسم شيشة ثابت وشاشة وطابعة للصنايعي.",
    loyverse: "مش ظاهر في صفحتهم إن في قسم شيشة.",
  },
  {
    topic: "العمل بدون إنترنت",
    cafeOs: "البيع بيكمل بدون إنترنت وبيزامن بعد رجوعه مع قائمة تعارضات.",
    loyverse: "صفحتهم بتذكر نقطة بيع من موبايل أو تابلت؛ تفاصيل العمل بدون إنترنت مش موضحة في الصفحة اللي قرأناها.",
  },
  {
    topic: "التجربة",
    cafeOs: "٧ أيام على كافيهك قبل الدفع.",
    loyverse: "الأساسي مجاني بدون كارت، وكل أد-أون عليه 7 أيام تجربة.",
  },
];

const FAQS = [
  {
    q: "Loyverse مجاني، ليه أدفع؟",
    a: "الأساسي عندهم مجاني فعلًا، والمميزات اللي كافيه بيحتاجها عادةً بتبقى أد-أونز مدفوعة لكل فرع وبالدولار. CAFE OS باقة واحدة بالجنيه فيها الكاشير والمخزون والتكلفة والشيشة والورديات والتقارير ومنيو QR مع بعض — قارن اللي محتاجه فعلًا في كافيهك.",
  },
  {
    q: "Loyverse بيدير الشيشة؟",
    a: "مش ظاهر في صفحتهم إن في قسم شيشة. مش معناها إنهم مش بيدعموها — معناها إنها مش مذكورة في اللي قرأناه، فالأفضل تسألهم لو الشيشة أساسية عندك.",
  },
  {
    q: "CAFE OS فيه نفس أد-أونز Loyverse؟",
    a: "CAFE OS مش بيبيع أد-أونز منفصلة: اللي في الباقة هو الكاشير والطاولات والشيشة والباريستا والمخزون والريسبي والتكلفة والموردين والمشتريات والموظفين والصلاحيات والورديات والخزنة ومنيو QR والتقارير والعمل بدون إنترنت.",
  },
];

export const Route = createFileRoute("/compare-loyverse")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("مقارنة Loyverse", PATH)) },
    ],
  }),
  loader: async () => loadCafeReviews(),
  component: CompareLoyversePage,
});

function CompareLoyversePage() {
  return (
    <PageShell
      eyebrow="مقارنة"
      title="CAFE OS ولا Loyverse؟"
      intro={`${BRAND_LEGAL}. أرقام Loyverse هنا من صفحة أسعارهم الرسمية، واللينك تحت. أي حاجة مش موثقة بنكتبها كسؤال مش كحقيقة.`}
    >
      <ReviewsTeaser reviews={Route.useLoaderData()} />
      <section>
        <h2 className="mb-3 text-xl font-bold">الأرقام المنشورة</h2>
        <p className="mb-4 text-sm leading-8 text-muted-foreground">
          من صفحة أسعار Loyverse:{" "}
          <a href={LOYVERSE_SOURCE} dir="ltr" className="font-medium underline underline-offset-4">
            {LOYVERSE_SOURCE}
          </a>
          . الأرقام بالدولار وغير شاملة الضرايب، وممكن تتغير — راجعها عندهم.
        </p>
        <div className="overflow-x-auto rounded-2xl border">
          <table className="w-full text-right text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="p-3 font-semibold">الموضوع</th>
                <th className="p-3 font-semibold">CAFE OS</th>
                <th className="p-3 font-semibold">Loyverse</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.topic} className="border-t align-top">
                  <td className="p-3 font-semibold">{row.topic}</td>
                  <td className="p-3 leading-7 text-muted-foreground">{row.cafeOs}</td>
                  <td className="p-3 leading-7 text-muted-foreground">{row.loyverse}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إيه اللي مش بنعرفه عنهم؟</h2>
        <ul className="space-y-2 text-sm leading-7 text-muted-foreground">
          <li>دعم العربية والمطبوعات العربية في الكافيه — مش موضح في الصفحة اللي قرأناها.</li>
          <li>هل في قسم شيشة أو إدارة لكافيه شيشة — مش مذكور عندهم في الصفحة اللي قرأناها.</li>
          <li>أسعارهم بالجنيه المصري لو بتدفع من مصر — الصفحة بتعرض بالدولار.</li>
        </ul>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/compare-foodics", label: "CAFE OS ولا Foodics؟" },
          { to: "/system", label: "سيستم إدارة كافيهات في مصر" },
          { to: "/features", label: "كل مميزات النظام" },
        ]}
      />
    </PageShell>
  );
}
