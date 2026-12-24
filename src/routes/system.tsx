import { createFileRoute, Link } from "@tanstack/react-router";

import { Faq, PageShell, RelatedLinks, SITE_ORIGIN, breadcrumbStructuredData, faqStructuredData } from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

const PATH = "/system";
const TITLE = "سيستم إدارة كافيهات في مصر | CAFE OS";
const DESCRIPTION =
  "CAFE OS نظام كافيهات مصر: كاشير وطاولات، شيشة وباريستا، مخزون وخامات وتكلفة الكوب، منيو QR، شغل بدون إنترنت، وتقارير — باقة واحدة بكل المميزات وتجربة ٧ أيام.";

const CAPABILITIES = [
  {
    title: "كاشير وطاولات",
    body: "طلبات الترابيزات والتيك أواي، فاتورة واحدة لكل ترابيزة، تقسيم الدفع على أكتر من طريقة، وفاتورة مؤقتة للجست قبل التحصيل.",
  },
  {
    title: "شيشة",
    body: "قسم شيشة ثابت في المنيو: أي صنف شيشة بيروح على شاشة وطابعة الصنايعي، وبيسجل في نفس فاتورة الجست مع باقي الأصناف.",
  },
  {
    title: "باريستا",
    body: "شاشة باريستا منفصلة بتعرض الطلبات بس، والزرار الوحيد «جاهز» — والتذكرة بتطلع على طابعة الباريستا أول ما الطلب يتبعت.",
  },
  {
    title: "مخزون وخامات",
    body: "خامات بالكيلو والجرام، فواتير مشتريات بتدخل المخزن والمصروفات مع بعض، جرد بشكل جدول، وتحذير قبل ما الصنف يخلص.",
  },
  {
    title: "بدون إنترنت",
    body: "الكاشير بيكمل يبيع والنت قاطع، وأول ما يرجع النظام يزامن العمليات، ولو حصل تعارض في الكميات بيظهرلك عشان تراجعه.",
  },
  {
    title: "منيو QR",
    body: "منيو الكافيه بلينك وQR، الجست يفتحه من الموبايل من غير تطبيق، والطلب يوصل للكاشير والبارista برقم الترابيزة.",
  },
];

/**
 * Direct, quotable answers: one sentence each, linkable, no superlatives.
 */
const DIRECT_ANSWERS = [
  {
    q: "ما هو CAFE OS؟",
    a: "CAFE OS نظام إدارة كافيهات مصري من Eagle Group، بيمسك التشغيل من الطلب لحد قفل الوردية: كاشير وطاولات، مخزون وخامات، ريسبي وتكلفة الكوب، موردين ومشتريات، ورديات وموظفين، منيو QR، وتقارير.",
  },
  {
    q: "لمين؟",
    a: "للكافيهات في مصر — كافيه قهوة أو كافيه بشيشة أو كافيه صغير بيبدأ — والاشتراك للكافيه مش لكل مستخدم.",
  },
  {
    q: "إيه الفرق بينه وبين كاشير عادي؟",
    a: "الكاشير العادي بيسجل مبيعات؛ CAFE OS بيربط كل صنف بريسبته وخاماته، فبيعرف تكلفة الكوب من أسعار الخامات الفعلية وبيعرض هامش الربح مع كل صنف.",
  },
  {
    q: "إزاي بيحسب تكلفة الوصفة؟",
    a: "من ريسبي المنتج وكميات الخامات بوحداتها وأسعارها من فواتير الشراء الفعلية، وأي تحديث في سعر خامة بينعكس على تكلفة كل منتج داخلة فيه.",
  },
  {
    q: "إزاي بيدير المخزون والمشتريات؟",
    a: "فاتورة الشراء بتزوّد المخزون وتسجّل المصروف وتحدّث تكلفة الخامة من نفس الفاتورة، وفيه جرد بشكل جدول وحركات وهالك بسبب مسجّل.",
  },
  {
    q: "الأسعار ومدة التجربة؟",
    a: "باقة واحدة بكل المميزات: 1,500 جنيه شهري، 3,500 لمدة 3 شهور، 6,000 لمدة 6 شهور، 10,000 في السنة، وتجربة ٧ أيام على كافيهك من غير دفع.",
  },
  {
    q: "إزاي أبدأ؟",
    a: "من صفحة التسجيل: حساب كافيهك، المنيو والخامات، ثم ٧ أيام تجربة، وبعدها تختار مدة الاشتراك من صفحة الأسعار.",
  },
];

const FAQS = [
  {
    q: "CAFE OS كاشير بس؟",
    a: "لأ. CAFE OS نظام إدارة كافيهات كامل: كاشير وطاولات، شيشة، باريستا، مخزون وخامات، ريسبي وتكلفة الكوب، موردين ومشتريات، موظفين وصلاحيات، منيو QR، وتقارير. الكاشير جزء منه.",
  },
  {
    q: "التجربة ٧ أيام معناها إيه؟",
    a: "بتجهز كافيهك على النظام وتشغل عليه ٧ أيام من غير دفع، وتشوف بنفسك هل يغطي شغلك ولا لأ.",
  },
  {
    q: "الأسعار كام؟",
    a: "باقة واحدة بكل المميزات: 1,500 جنيه شهري، أو 3,500 لمدة 3 شهور، أو 6,000 لمدة 6 شهور، أو 10,000 في السنة. التفاصيل في صفحة الأسعار.",
  },
];

export const Route = createFileRoute("/system")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("السيستم", PATH)) },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "SoftwareApplication",
          name: "CAFE OS | نظام كافيهات مصر",
          alternateName: ["كوفي أو إس", "كافيه أو إس", "Cafe OS Egypt"],
          applicationCategory: "BusinessApplication",
          operatingSystem: "Web, Android, iOS",
          inLanguage: "ar-EG",
          url: `${SITE_ORIGIN}${PATH}`,
          description: DESCRIPTION,
          publisher: { "@type": "Organization", name: BRAND_LEGAL },
          offers: [
            { "@type": "Offer", name: "شهري", price: "1500", priceCurrency: "EGP" },
            { "@type": "Offer", name: "3 شهور", price: "3500", priceCurrency: "EGP" },
            { "@type": "Offer", name: "6 شهور", price: "6000", priceCurrency: "EGP" },
            { "@type": "Offer", name: "سنوي", price: "10000", priceCurrency: "EGP" },
          ],
        }),
      },
    ],
  }),
  loader: async () => loadCafeReviews(),
  component: SystemPage,
});

function SystemPage() {
  return (
    <PageShell
      eyebrow="السيستم"
      title="سيستم إدارة كافيهات في مصر"
      intro={`${BRAND_LEGAL}: نظام واحد بيمسك تشغيل الكافيه من أول الطلب لحد تقرير قفل الوردية. مش كاشير بس — إدارة كاملة، وباقة واحدة فيها كل المميزات.`}
    >
      <ReviewsTeaser reviews={Route.useLoaderData()} />
      <section>
        <h2 className="mb-4 text-xl font-bold">إيه اللي بيديره CAFE OS؟</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {CAPABILITIES.map((item) => (
            <div key={item.title} className="rounded-2xl border bg-card/60 p-5">
              <h3 className="mb-2 text-sm font-bold">{item.title}</h3>
              <p className="text-sm leading-7 text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تجربة ٧ أيام</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          بتفتح حساب كافيهك، بتجهز المنيو والخامات، وبتشغل عليه ٧ أيام من غير
          دفع. بعدها بتقرر. مفيش ارتباط قبل ما تجرب.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الأسعار</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          باقة واحدة بكل المميزات: 1,500 جنيه شهري، 3,500 لمدة 3 شهور، 6,000
          لمدة 6 شهور، و10,000 في السنة.{" "}
          <Link to="/pricing" className="font-semibold text-primary underline underline-offset-4">
            شوف صفحة الأسعار كاملة
          </Link>
          .
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إجابات مباشرة عن CAFE OS</h2>
        <dl className="space-y-4">
          {DIRECT_ANSWERS.map((item) => (
            <div key={item.q} className="rounded-2xl border bg-card/60 p-5">
              <dt className="text-sm font-bold">{item.q}</dt>
              <dd className="mt-2 text-sm leading-8 text-muted-foreground">{item.a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/how-it-works", label: "إزاي السيستم بيشتغل خطوة بخطوة" },
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/compare-foodics", label: "CAFE OS ولا Foodics؟" },
          { to: "/compare-dexef", label: "CAFE OS ولا DEXEF؟" },
          { to: "/compare-hyper-design", label: "CAFE OS ولا Hyper Design؟" },
          { to: "/compare-noaat", label: "CAFE OS ولا Noaat؟" },
          { to: "/compare-eco-nizam", label: "CAFE OS ولا Eco Nozom؟" },
          { to: "/compare-tawlety", label: "CAFE OS ولا Tawlety؟" },
          { to: "/compare-loyverse", label: "CAFE OS ولا Loyverse؟" },
          { to: "/features", label: "كل مميزات النظام" },
        ]}
      />
    </PageShell>
  );
}
