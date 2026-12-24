import { createFileRoute, Link } from "@tanstack/react-router";

import {
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

const PATH = "/foodics-alternative-shisha";
const TITLE = "بديل فودكس للكافيهات اللي فيها شيشة في مصر | نظام كافيهات مصر";
const DESCRIPTION =
  "سيستم كافيه فيه شيشة في مصر وسعره أقل من فودكس: مقارنة أرقام من صفحة أسعار فودكس المصرية (أرخص باقة 2,848.95 جنيه/شهر بالدفع السنوي = 34,187.40 في السنة) مع CAFE OS (1,500 شهري أو 10,000 في السنة)، وقسم شيشة بشاشة وطابعة للصنايعي.";

// Foodics' own published Egypt pricing page. Every number and every feature
// claim about them on this page comes from here, and the page carries the link
// next to the table so a reader can check it.
const FOODICS_PRICING = "https://www.foodics.com/ar/foodics-pricing-egypt/";

const ROWS: { topic: string; foodics: string; cafeOs: string }[] = [
  {
    topic: "السعر الشهري (أرخص باقة)",
    foodics:
      "2,848.95 جنيه في الشهر لو دفعت سنوي، أو 3,019.89 جنيه في الشهر لو دفعت ربع سنوي (الباقة الأساسية).",
    cafeOs: "1,500 جنيه في الشهر، أو 833 جنيه في الشهر لو اخترت السنة (10,000 ÷ 12).",
  },
  {
    topic: "الإجمالي في السنة",
    foodics:
      "34,187.40 جنيه للباقة الأساسية (2,848.95 × 12)، و44,804.04 جنيه للباقة المتقدمة (3,733.67 × 12).",
    cafeOs: "10,000 جنيه في السنة، أو 18,000 جنيه لو فضلت تدفع شهري طول السنة (1,500 × 12).",
  },
  {
    topic: "الباقات والمميزات",
    foodics:
      "باقتين منشورتين: الأساسية والمتقدمة. المتقدمة بتضيف برنامج الولاء، واجهة API مخصصة، جهاز النادل، الإيصالات الرقمية، ربط تطبيقات التوصيل، تقارير ذكاء الأعمال، المطابخ السحابية، والموقع الأونلاين.",
    cafeOs: "باقة واحدة بكل المميزات. اللي بتختاره هو المدة بس: شهر، 3 شهور، 6 شهور، سنة.",
  },
  {
    topic: "الشيشة وفصل الصنايعي",
    foodics:
      "مش لاقيين في صفحاتهم المنشورة (صفحة الأسعار) ذكر لقسم شيشة أو لمحطة صنايعي شيشة. لو الشيشة أساسية عندك، اسألهم مباشرة.",
    cafeOs:
      "قسم شيشة ثابت كتصنيف منتج. أي صنف شيشة بيروح لوحده على شاشة وطابعة الصنايعي، والفاتورة الواحدة ممكن تجمع مشروبات وشيشة مع بعض.",
  },
  {
    topic: "الفروع والحسابات",
    foodics:
      "صفحة أسعارهم مش بتحدد عدد الفروع ولا عدد الحسابات اللي داخلة في السعر؛ بيتحدد مع فريقهم.",
    cafeOs: "الاشتراك على الكافيه، والموظفين بيدخلوا بحساباتهم في نفس الاشتراك.",
  },
  {
    topic: "العمل بدون إنترنت",
    foodics:
      "صفحتهم بتوصف النظام بأنه كاشير سحابي؛ تفاصيل الشغل بدون إنترنت مش موضحة في الصفحة اللي قرأناها.",
    cafeOs:
      "الكاشير بيكمل يبيع والنت قاطع، وبيزامن أول ما النت يرجع، مع قائمة تعارضات لو الكميات اختلفت.",
  },
  {
    topic: "التجربة قبل الدفع",
    foodics:
      "نسخة تجريبية بعد ما تبعت الطلب، وبتتضمن دورة تدريبية على حسب احتياج المطعم (من صفحتهم).",
    cafeOs: "7 أيام تجربة على كافيهك قبل أي دفع.",
  },
  {
    topic: "مميزات عندهم ومش عندنا",
    foodics:
      "برنامج ولاء، واجهة API مخصصة، ربط تطبيقات التوصيل، تقارير ذكاء أعمال، جهاز نادل، إيصالات رقمية، مطابخ سحابية، موقع أونلاين، متجر تطبيقات، كوبونات وبطاقات هدايا.",
    cafeOs: "مش موجودة في الباقة. لو واحدة منها أساسية في شغلك، فودكس عندها.",
  },
];

const PLANS = [
  { name: "شهري", price: "1,500", period: "جنيه / شهر" },
  { name: "3 شهور", price: "3,500", period: "جنيه / 3 شهور" },
  { name: "6 شهور", price: "6,000", period: "جنيه / 6 شهور" },
  { name: "سنوي", price: "10,000", period: "جنيه / سنة" },
];

// Every answer starts with the number or the formula, then explains it — the
// shape a search engine and an AI assistant quote.
const FAQS = [
  {
    q: "اشتراك سيستم الكافيه في مصر كام؟",
    lead: "1,500 جنيه في الشهر، أو 10,000 جنيه في السنة.",
    rest: "دي أسعار CAFE OS المنشورة على صفحة الأسعار: 1,500 شهري، 3,500 لـ3 شهور، 6,000 لـ6 شهور، 10,000 للسنة، وكل الباقات فيها نفس المميزات بالكامل مع 7 أيام تجربة قبل الدفع. وللمقارنة، أرخص باقة منشورة عند فودكس 2,848.95 جنيه في الشهر بالدفع السنوي، يعني 34,187.40 جنيه في السنة.",
  },
  {
    q: "إزاي أحسب تكلفة كوب القهوة؟",
    lead: "التكلفة = (خامات الكوب المستهلكة ÷ عدد الأكواب) + تكلفة الكوب والتغطية + أي إضافات.",
    rest: "الخامات المستهلكة مش اللي اشتريتها، هي اللي اتصرفت فعلاً: البن واللبن اللي دخلوا في الأكواب، مش اللبن اللي اتكب أو اترمي. في CAFE OS التكلفة بتتحسب من الريسيبي وبتتخصم بطريقة FIFO (الخامة القديمة بتتصرف الأول بسعرها)، فتكلفة الكوب بتتحدث لوحدها لما سعر اللبن أو البن يتغير. وفي حاسبة على الموقع تحسبها في دقيقة: صفحة حاسبة تكلفة الكوب.",
  },
  {
    q: "هل فيه سيستم كافيه فيه شيشة؟",
    lead: "أيوه: CAFE OS فيه قسم شيشة جوه النظام نفسه.",
    rest: "الشيشة تصنيف منتج ثابت، وأي صنف شيشة بيتبعت لوحده على شاشة وطابعة الصنايعي، وحساب الصنايعي بيشوف طلبات الشيشة بس. الفاتورة الواحدة ممكن تجمع مشروبات وشيشة، وتقرير الوردية بيجمع الاتنين. في صفحات فودكس المنشورة اللي قرأناها مفيش ذكر للشيشة — ده مش دليل إنهم مش بيدعموها، بس معناه إنها مش موثقة عندهم؛ لو الشيشة أساسية عندك اسألهم.",
  },
];

const PRODUCT_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "Product",
  "@id": `${SITE_ORIGIN}${PATH}#product`,
  name: "CAFE OS",
  alternateName: ["نظام كافيهات مصر", "كوفي أو إس", "كافيه أو إس", "Cafe OS Egypt"],
  description:
    "نظام إدارة كافيهات في مصر: كاشير وطاولات، قسم شيشة بشاشة وطابعة للصنايعي، مخزون وتكلفة الكوب، منيو QR، ورديات وتقارير، وعمل بدون إنترنت. باقة واحدة بكل المميزات.",
  brand: { "@type": "Brand", name: BRAND_LEGAL },
  category: "نظام إدارة كافيهات",
  url: `${SITE_ORIGIN}${PATH}`,
  areaServed: { "@type": "Country", name: "Egypt" },
  // Same four plans and the same EGP prices printed on /pricing.
  offers: PLANS.map((plan) => ({
    "@type": "Offer",
    name: `اشتراك ${plan.name}`,
    price: plan.price.replace(/,/g, ""),
    priceCurrency: "EGP",
    url: `${SITE_ORIGIN}/pricing`,
    eligibleRegion: { "@type": "Country", name: "Egypt" },
  })),
};

export const Route = createFileRoute("/foodics-alternative-shisha")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("بديل فودكس للكافيهات اللي فيها شيشة", PATH)) },
      { type: "application/ld+json", children: JSON.stringify(PRODUCT_SCHEMA) },
    ],
  }),
  loader: async () => loadCafeReviews(),
  component: ShishaFoodicsPage,
});

function ShishaFoodicsPage() {
  return (
    <PageShell
      eyebrow="بديل فودكس"
      title="بديل فودكس للكافيهات اللي فيها شيشة في مصر"
      intro={`${BRAND_LEGAL}. الصفحة دي للكافيه اللي بيقدّم شيشة وبيدور على نظام كاشير وإدارة أرخص من فودكس. كل رقم عن فودكس هنا من صفحة أسعارهم المصرية المنشورة، واللينك في آخر الصفحة — الأرقام دي بتاعتهم وممكن تتغير في أي وقت، راجعها عندهم قبل أي قرار.`}
    >
      <ReviewsTeaser reviews={Route.useLoaderData()} />
      <section>
        <h2 className="mb-3 text-xl font-bold">الخلاصة في ٤ سطور</h2>
        <ul className="space-y-2 text-sm leading-8 text-muted-foreground">
          <li>
            أرخص باقة منشورة عند فودكس: <bdi className="font-semibold text-foreground">2,848.95 جنيه</bdi> في
            الشهر بالدفع السنوي، يعني <bdi className="font-semibold text-foreground">34,187.40 جنيه</bdi> في
            السنة.
          </li>
          <li>
            CAFE OS: <bdi className="font-semibold text-foreground">1,500 جنيه</bdi> شهري، أو{" "}
            <bdi className="font-semibold text-foreground">10,000 جنيه</bdi> في السنة، وكل الباقات فيها نفس
            المميزات.
          </li>
          <li>
            الشيشة: عند CAFE OS قسم شيشة ثابت وشاشة وطابعة للصنايعي؛ في صفحات فودكس المنشورة مش لاقيين ذكر
            للشيشة.
          </li>
          <li>
            فودكس عندها حاجات CAFE OS مش بيقدمها (ولاء، API، ربط تطبيقات التوصيل، تقارير BI، متجر تطبيقات) —
            مكتوبة كلها تحت بالكامل، من غير لف.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">مقارنة بالأرقام</h2>
        <p className="mb-4 text-sm leading-8 text-muted-foreground">
          الأرقام اللي في عمود فودكس من صفحة أسعارهم في مصر:{" "}
          <a href={FOODICS_PRICING} dir="ltr" className="font-medium underline underline-offset-4">
            foodics.com/ar/foodics-pricing-egypt
          </a>
          . اللي في عمود CAFE OS من{" "}
          <Link to="/pricing" className="font-medium underline underline-offset-4">
            صفحة أسعارنا
          </Link>
          .
        </p>
        <div className="overflow-x-auto rounded-2xl border">
          <table className="w-full text-right text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="p-3 font-semibold">الموضوع</th>
                <th className="p-3 font-semibold">فودكس</th>
                <th className="p-3 font-semibold">CAFE OS</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.topic} className="border-t align-top">
                  <td className="p-3 font-semibold">{row.topic}</td>
                  <td className="p-3 leading-7 text-muted-foreground">{row.foodics}</td>
                  <td className="p-3 leading-7 text-muted-foreground">{row.cafeOs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إيه اللي فودكس أحسن فيه فعلاً؟</h2>
        <p className="mb-3 text-sm leading-8 text-muted-foreground">
          كتير. دي حاجات موجودة في باقاتهم المنشورة ومش موجودة عندنا، ولو واحدة منها أساسية في شغلك فالأحسن
          تختارهم:
        </p>
        <ul className="grid gap-2 text-sm leading-7 sm:grid-cols-2">
          {[
            "برنامج ولاء للعملاء",
            "واجهة API مخصصة",
            "ربط مع تطبيقات التوصيل",
            "تقارير ذكاء أعمال (BI)",
            "جهاز نادل",
            "إيصالات رقمية",
            "المطابخ السحابية وتعدد العلامات",
            "موقع أونلاين للمطعم",
            "متجر تطبيقات وتكاملات",
            "كوبونات وبطاقات هدايا وعروض",
          ].map((item) => (
            <li key={item} className="rounded-xl border bg-card/50 px-4 py-2">
              {item}
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm leading-8 text-muted-foreground">
          الباقة الأساسية عندهم منشور فيها كمان: كاشير سحابي، إدارة المنيو، إدارة العملاء، لوحة تحكم،
          تقارير، مخزون، وإدارة طاولات. اللي مش لاقيينه في المنشور عندهم هو الشيشة.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">قسم الشيشة في CAFE OS</h2>
        <p className="mb-3 text-sm leading-8 text-muted-foreground">
          الشيشة عندنا مش خانة في المنيو وخلاص، هي مسار شغل كامل:
        </p>
        <ul className="space-y-2 text-sm leading-8 text-muted-foreground">
          <li>
            <span className="font-semibold text-foreground">تصنيف ثابت:</span> الشيشة قسم منتجات جوه النظام،
            بأصنافها وأسعارها.
          </li>
          <li>
            <span className="font-semibold text-foreground">شاشة وطابعة للصنايعي:</span> أي صنف شيشة بيتحول
            لوحده على محطة الشيشة، بتذكرة مطبوعة، من غير ما يعدي على الباريستا.
          </li>
          <li>
            <span className="font-semibold text-foreground">حساب الصنايعي:</span> بيدخل بحسابه ويشوف طلبات
            الشيشة بس، من غير صلاحيات على باقي النظام.
          </li>
          <li>
            <span className="font-semibold text-foreground">فاتورة واحدة:</span> الترابيزة تفتح فاتورة واحدة
            فيها مشروبات وشيشة، والكاشير بيحصّل مرة واحدة، والوردية بتتقفل برقم واحد.
          </li>
        </ul>
        <p className="mt-4 text-sm leading-8 text-muted-foreground">
          عن فودكس: مش لاقيين في صفحاتهم المنشورة اللي قرأناها (صفحة الأسعار) أي ذكر لقسم شيشة. مش معناها إنهم
          مش بيدعموها، معناها إنها مش موثقة في اللي قرأناه — لو الشيشة أساس شغلك، سؤالهم المباشر هو الحل
          الصح.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">أسعار CAFE OS بالتفصيل</h2>
        <p className="mb-4 text-sm leading-8 text-muted-foreground">
          باقة واحدة فيها كل المميزات، والفرق في المدة بس. كل الأسعار بالجنيه المصري، وفي 7 أيام تجربة قبل أي
          دفع.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {PLANS.map((plan) => (
            <div key={plan.name} className="rounded-2xl border bg-card p-5">
              <p className="text-sm font-semibold text-primary">{plan.name}</p>
              <p className="mt-2 text-2xl font-bold">{plan.price}</p>
              <p className="mt-1 text-xs text-muted-foreground">{plan.period}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm leading-8 text-muted-foreground">
          سنة كاملة بـ<bdi className="font-semibold text-foreground">10,000 جنيه</bdi>، مقابل{" "}
          <bdi className="font-semibold text-foreground">34,187.40 جنيه</bdi> لأرخص باقة منشورة عند فودكس على
          نفس السنة. الأرقام دي محسوبة من السعرين المنشورين، ومش وعد بإن فودكس مش هتغيّر سعرها.
        </p>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-bold">أسئلة قصيرة بإجابات قصيرة</h2>
        <div className="space-y-4">
          {FAQS.map((item) => (
            <div key={item.q} className="rounded-xl border p-4">
              <h3 className="mb-2 text-sm font-semibold">{item.q}</h3>
              <p className="text-sm font-semibold leading-7">{item.lead}</p>
              <p className="mt-2 text-sm leading-7 text-muted-foreground">{item.rest}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">المصادر</h2>
        <ul className="space-y-2 text-sm leading-7 text-muted-foreground">
          <li>
            أسعار فودكس في مصر (الأسعار والمميزات والتجربة):{" "}
            <a href={FOODICS_PRICING} dir="ltr" className="underline underline-offset-4">
              https://www.foodics.com/ar/foodics-pricing-egypt/
            </a>
          </li>
          <li>
            أسعار CAFE OS (الباقات الأربعة):{" "}
            <Link to="/pricing" className="underline underline-offset-4">
              {SITE_ORIGIN}/pricing
            </Link>
          </li>
        </ul>
        <p className="mt-4 text-sm leading-8 text-muted-foreground">
          الأرقام اللي عن فودكس اتقرأت من صفحتهم يوم 24 ديسمبر 2026، وممكن تتغير في أي وقت — الصفحة دي مش
          بتتكلم بالنيابة عنهم.
        </p>
      </section>

      <RelatedLinks
        items={[
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/compare-foodics", label: "CAFE OS ولا Foodics؟ المقارنة الكاملة" },
          { to: "/calculator", label: "حاسبة تكلفة الكوب" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
          { to: "/system", label: "سيستم إدارة كافيهات في مصر" },
        ]}
      />
    </PageShell>
  );
}
