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
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

const PATH = "/pricing";
const TITLE = "أسعار CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "أسعار CAFE OS، نظام كافيهات مصر: باقة واحدة بكل المميزات — 1,500 جنيه شهري، 3,500 لمدة 3 شهور، 6,000 لمدة 6 شهور، 10,000 في السنة. كل الباقات فيها نفس المميزات بالكامل، وتجربة ٧ أيام.";

// The approved plan prices. They come from the product owner's plan settings,
// not from a marketing estimate — never edit one without his approval.
const MONTHLY_PRICE = 1500;

type Duration = {
  name: string;
  months: number;
  price: number;
  period: string;
  /** The plan the owner wants shown at the top of the durations. */
  best?: boolean;
};

const DURATIONS: Duration[] = [
  { name: "سنوي", months: 12, price: 10000, period: "جنيه / سنة", best: true },
  { name: "6 شهور", months: 6, price: 6000, period: "جنيه / 6 شهور" },
  { name: "3 شهور", months: 3, price: 3500, period: "جنيه / 3 شهور" },
];

/** 1500 → "1,500". Written by hand so the server and the browser agree. */
function egp(value: number) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** What a duration works out to per month, and what it saves on the monthly price. */
function durationMath(plan: Duration) {
  return {
    perMonth: Math.round(plan.price / plan.months),
    savings: plan.months * MONTHLY_PRICE - plan.price,
  };
}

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
    q: "إزاي بيتكتب اسم CAFE OS بالعربي؟",
    a: "بيتكتب كمان «كوفي أو إس» أو «كافيه أو إس» أو «كوفي او اس» — كلها نفس النظام، CAFE OS من Eagle Group.",
  },
  {
    q: "هل الباقات مختلفة في المميزات؟",
    a: "لأ. كل الباقات فيها نفس المميزات بالكامل. الفرق الوحيد في مدة الاشتراك وسعرها.",
  },
  {
    q: "أقدر أدفع لمدة أطول؟",
    a: "أيوه — 3 شهور و6 شهور وسنة. كل ما المدة تطول السعر بيقل: الشهر في الباقة السنوية بيطلع 833 جنيه بدل 1,500.",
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
  head: () => {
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
      intro={`${BRAND_LEGAL}. CAFE OS — اللي بيتكتب كمان «كوفي أو إس» — باقة واحدة فيها كل المميزات، والفرق بين الباقات في المدة بس. الأسعار بالجنيه المصري.`}
    >
      {/* The monthly price is the headline: it is the number a cafe owner compares first. */}
      <section className="rounded-3xl border-2 border-primary bg-card px-5 py-8 text-center sm:px-8">
        <p className="text-xs font-bold tracking-widest text-primary">الباقة الشهرية</p>
        <p className="mt-4 flex flex-wrap items-baseline justify-center gap-x-2">
          <span className="text-5xl font-bold leading-none">{egp(MONTHLY_PRICE)}</span>
          <span className="text-sm font-semibold text-muted-foreground">جنيه / شهر</span>
        </p>
        <p className="mx-auto mt-4 max-w-md text-sm leading-8 text-muted-foreground">
          تدفع شهر بشهر، وكل المميزات مفتوحة من أول يوم — من غير رسوم إعداد.
        </p>
        <Link
          to="/auth"
          className="mt-6 inline-block rounded-full bg-primary px-7 py-3 text-sm font-bold text-primary-foreground hover:opacity-90"
        >
          ابدأ تجربة ٧ أيام
        </Link>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تحب تدفع مدة أطول؟ السعر بيقل</h2>
        <p className="mb-4 text-sm leading-8 text-muted-foreground">
          نفس الباقة بالظبط، بتدفع مقدمًا فتوفّر. الباقة السنوية هي الأوفر.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {DURATIONS.map((plan) => {
            const { perMonth, savings } = durationMath(plan);
            return (
              <div
                key={plan.name}
                className={`relative rounded-2xl border bg-card p-6 ${
                  plan.best ? "border-primary shadow-sm sm:col-span-2" : ""
                }`}
              >
                {plan.best && (
                  <span className="absolute left-4 top-4 rounded-full bg-primary px-3 py-1 text-[11px] font-bold text-primary-foreground">
                    الأوفر
                  </span>
                )}
                <p className="text-sm font-semibold text-primary">{plan.name}</p>
                <p className="mt-3 flex flex-wrap items-baseline gap-x-2">
                  <span className="text-3xl font-bold">{egp(plan.price)}</span>
                  <span className="text-xs font-semibold text-muted-foreground">
                    {plan.period}
                  </span>
                </p>
                <p className="mt-3 text-sm text-foreground">
                  حوالي {egp(perMonth)} جنيه في الشهر
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  توفير {egp(savings)} جنيه عن الدفع الشهري
                </p>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs leading-7 text-muted-foreground">
          الحساب على أساس سعر الشهر العادي: {egp(MONTHLY_PRICE)} جنيه × عدد شهور المدة.
        </p>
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

      <ReviewsTeaser reviews={Route.useLoaderData()} />

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/system", label: "سيستم إدارة كافيهات في مصر" },
          { to: "/features", label: "كل مميزات النظام" },
          { to: "/compare-foodics", label: "CAFE OS ولا Foodics؟" },
          { to: "/compare-dexef", label: "CAFE OS ولا DEXEF؟" },
          { to: "/compare-hyper-design", label: "CAFE OS ولا Hyper Design؟" },
          { to: "/compare-noaat", label: "CAFE OS ولا Noaat؟" },
          { to: "/compare-eco-nizam", label: "CAFE OS ولا Eco Nozom؟" },
          { to: "/compare-tawlety", label: "CAFE OS ولا Tawlety؟" },
          { to: "/compare-loyverse", label: "CAFE OS ولا Loyverse؟" },
        ]}
      />
    </PageShell>
  );
}
