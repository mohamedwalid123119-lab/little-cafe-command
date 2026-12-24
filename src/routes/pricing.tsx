import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";
import {
  averageOf,
  cafesLabel,
  hasAnnouncedAverage,
  loadCafeReviews,
  reviewsProductJsonLd,
} from "@/lib/cafe-reviews";

const PATH = "/pricing";
const TITLE = "أسعار CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "أسعار CAFE OS، نظام كافيهات مصر: باقة واحدة بكل المميزات — 1,500 جنيه شهري، 3,500 لمدة 3 شهور، 6,000 لمدة 6 شهور، 10,000 في السنة. كل الباقات فيها نفس المميزات بالكامل، وتجربة ٧ أيام.";

// The approved plan prices. They come from the product owner's plan settings,
// not from a marketing estimate — never edit one without his approval.
const PLANS = [
  { name: "شهري", price: "1,500", period: "جنيه / شهر", note: "تدفع شهر بشهر", best: false },
  { name: "3 شهور", price: "3,500", period: "جنيه / 3 شهور", note: "أوفر من الشهري", best: false },
  { name: "6 شهور", price: "6,000", period: "جنيه / 6 شهور", note: "أوفر من 3 شهور", best: false },
  {
    name: "سنوي",
    price: "10,000",
    period: "جنيه / سنة",
    note: "أوفر باقة على المدة الطويلة",
    best: true,
  },
];

const INCLUDED = [
  "كاشير وطاولات وفاتورة واحدة لكل ترابيزة",
  "تقسيم الدفع على أكتر من طريقة (كاش / كارت / محفظة / إنستاباي / تحويل)",
  "قسم شيشة وشاشة وطابعة للصنايعي",
  "شاشة باريستا وطابعة تذاكر",
  "مخزون وخامات بالكيلو والجرام وجرد بشكل جدول",
  "ريسبي وتكلفة كل منتج وهامش ربحه",
  "موردين وفواتير مشتريات ومصروفات",
  "موظفين وصلاحيات لكل دور وشفتات وخزنة",
  "منيو QR والطلب من الترابيزة بدون تطبيق",
  "تقارير التشغيل وتقرير قفل الوردية على تيليجرام بعد ربط شات المالك",
  "العمل بدون إنترنت والمزامنة بعد رجوعه",
];

const FAQS = [
  {
    q: "هل الباقات مختلفة في المميزات؟",
    a: "لأ. كل الباقات فيها نفس المميزات بالكامل. الفرق الوحيد في مدة الاشتراك وسعرها.",
  },
  {
    q: "في تجربة قبل الدفع؟",
    a: "أيوه، ٧ أيام تجربة على كافيهك قبل أي اشتراك.",
  },
  {
    q: "السعر لكل كافيه ولا لكل مستخدم؟",
    a: "الاشتراك للكافيه: الموظفين بيدخلوا بحساباتهم في نفس الاشتراك.",
  },
  {
    q: "في رسوم إعداد؟",
    a: "مفيش رسوم إعداد مذكورة في الباقات اللي فوق. أي تغيير في الأسعار أو الرسوم بيتكتب على الصفحة دي.",
  },
];

export const Route = createFileRoute("/pricing")({
  // The page states the real rating when there is one, so it reads the same
  // published testimonials /reviews reads. Empty is a valid answer: no schema.
  loader: async () => loadCafeReviews(),
  head: ({ loaderData }) => {
    const reviews = loaderData ?? [];
    return {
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
        {
          type: "application/ld+json",
          children: JSON.stringify(breadcrumbStructuredData("الأسعار", PATH)),
        },
        ...(reviews.length > 0
          ? [
              {
                type: "application/ld+json",
                children: JSON.stringify(reviewsProductJsonLd(reviews)),
              },
            ]
          : []),
      ],
    };
  },
  component: PricingPage,
});

function PricingPage() {
  return (
    <PageShell
      eyebrow="الأسعار"
      title="أسعار CAFE OS"
      intro={`${BRAND_LEGAL}. باقة واحدة فيها كل المميزات، والفرق بين الباقات في المدة بس. الأسعار بالجنيه المصري.`}
    >
      <section className="grid gap-4 sm:grid-cols-2">
        {PLANS.map((plan) => (
          <div
            key={plan.name}
            className={`relative rounded-2xl border bg-card p-6 ${plan.best ? "border-primary shadow-sm" : ""}`}
          >
            {plan.best && (
              <span className="absolute left-4 top-4 rounded-full bg-primary px-3 py-1 text-[11px] font-bold text-primary-foreground">
                أوفر
              </span>
            )}
            <p className="text-sm font-semibold text-primary">{plan.name}</p>
            <p className="mt-3 text-3xl font-bold">{plan.price}</p>
            <p className="mt-1 text-xs text-muted-foreground">{plan.period}</p>
            <p className="mt-4 text-xs text-muted-foreground">{plan.note}</p>
          </div>
        ))}
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إيه اللي داخل في كل باقة؟</h2>
        <p className="mb-4 text-sm leading-8 text-muted-foreground">
          كل الباقات فيها نفس المميزات دي بالكامل — مفيش مميزات مقفولة في باقة ومفتوحة في باقة
          تانية.
        </p>
        <ul className="grid gap-2 text-sm leading-7 sm:grid-cols-2">
          {INCLUDED.map((item) => (
            <li key={item} className="rounded-xl border bg-card/50 px-4 py-2">
              {item}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تجربة ٧ أيام</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          بتبدأ بـ٧ أيام تجربة على كافيهك من غير دفع. لو النظام عجبك بتختار مدة الاشتراك وتكمل.
          الاشتراك للكافيه مش لكل مستخدم، وكل المميزات مفتوحة في التجربة.
        </p>
      </section>

      <section className="rounded-2xl border bg-card p-5">
        <h2 className="mb-2 text-xl font-bold">آراء كافيهات بتستخدم CAFE OS</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          {(() => {
            const reviews = Route.useLoaderData();
            if (reviews.length === 0) {
              return "لسه مفيش شهادات منشورة. كل شهادة بتتنشر بكلام صاحب الكافيه نفسه وبتقييمه.";
            }
            return hasAnnouncedAverage(reviews)
              ? `${cafesLabel(reviews.length)} شاركوا تجربتهم، ومتوسط تقييمهم ${averageOf(reviews).toFixed(1)} من ٥. الكلام بكلامهم زي ما هو.`
              : `${cafesLabel(reviews.length)} شارك تجربته، بكلامه زي ما هو.`;
          })()}
        </p>
        <Link
          to="/reviews"
          className="mt-3 inline-block text-sm font-bold text-primary underline underline-offset-4"
        >
          شوف آراء كافيهات بتستخدم CAFE OS
        </Link>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/system", label: "سيستم إدارة كافيهات في مصر" },
          { to: "/features", label: "كل مميزات النظام" },
          { to: "/compare-foodics", label: "CAFE OS ولا Foodics؟" },
          { to: "/compare-loyverse", label: "CAFE OS ولا Loyverse؟" },
        ]}
      />
    </PageShell>
  );
}
