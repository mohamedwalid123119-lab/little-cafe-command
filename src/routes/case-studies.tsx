import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews, toArabicDigits } from "@/lib/cafe-reviews";

/**
 * Case studies, built only from what the cafes wrote on /rate.
 *
 * Every line here is a row from public.cafe_reviews: the problem before CAFE OS,
 * the first difference they noticed, and their own words if they wrote any.
 * Nothing is added — no numbers, no results, no timelines — because those would
 * be claims the cafes never made.
 */
const PATH = "/case-studies";
const TITLE = "دراسات حالة: كافيهات بتستخدم CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "دراسات حالة من كافيهات مصرية بتستخدم CAFE OS، بكلامها هي: المشكلة قبل النظام، أول فرق لاحظوه، وتجربتهم بالنص. من غير أي أرقام مش منشورة.";

const FAQS = [
  {
    q: "الكلام ده كلام مين؟",
    a: "كلام الكافيهات نفسها. كل كافيه كتب إجاباته على صفحة الآراء، واتنشرت هنا زي ما هي بالاسم والمنطقة.",
  },
  {
    q: "فيه أرقام عن نسبة التحسن؟",
    a: "لأ. إحنا مش بنكتب أرقام محدش من الكافيهات قالها. اللي مكتوب هو اللي قالوه، وبس.",
  },
  {
    q: "أقدر أقرا كل الآراء؟",
    a: "أيوه، صفحة الآراء فيها الشهادات كاملة بنصها وبتقييمها.",
  },
];

export const Route = createFileRoute("/case-studies")({
  loader: async () => loadCafeReviews(),
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "article" },
      { property: "og:locale", content: "ar_EG" },
      { property: "og:url", content: `${SITE_ORIGIN}${PATH}` },
    ],
    links: [{ rel: "canonical", href: `${SITE_ORIGIN}${PATH}` }],
    scripts: [
      { type: "application/ld+json", children: JSON.stringify(faqStructuredData(FAQS)) },
      {
        type: "application/ld+json",
        children: JSON.stringify(breadcrumbStructuredData("دراسات حالة", PATH)),
      },
    ],
  }),
  component: CaseStudiesPage,
});

function CaseStudiesPage() {
  const reviews = Route.useLoaderData();

  return (
    <PageShell
      eyebrow="دراسات حالة"
      title="كافيهات بتستخدم CAFE OS — بكلامها"
      intro="CAFE OS من Eagle Group — نظام تشغيل الكافيهات في مصر. كل دراسة حالة هنا مبنية على إجابات كافيه حقيقي على صفحة الآراء: المشكلة قبل النظام، وأول فرق لاحظوه، وتجربتهم بالنص."
    >
      {reviews.length === 0 ? (
        <p className="rounded-2xl border bg-card px-5 py-6 text-sm leading-8 text-muted-foreground">
          لسه مفيش دراسات حالة منشورة. أول ما كافيه يوافق إن كلامه يتنشر باسمه، هيتحط هنا زي ما هو.
        </p>
      ) : (
        <div className="space-y-6">
          {reviews.map((review) => (
            <article key={review.id} className="rounded-2xl border bg-card p-5">
              <h2 className="text-lg font-bold">
                {review.cafe_name} · {review.area}
              </h2>
              <p className="mt-1 text-xs font-bold text-primary">
                {toArabicDigits(Number(review.rating))} من ٥ — كافيه بيستخدم CAFE OS
              </p>
              <dl className="mt-4 space-y-3 text-sm leading-8">
                <div>
                  <dt className="font-bold">المشكلة قبل النظام</dt>
                  <dd className="text-muted-foreground">{review.q1_before}</dd>
                </div>
                <div>
                  <dt className="font-bold">أول فرق لاحظوه</dt>
                  <dd className="text-muted-foreground">{review.q2_first_change}</dd>
                </div>
                <div>
                  <dt className="font-bold">ينصحوا بيه؟</dt>
                  <dd className="text-muted-foreground">{review.q3_recommend}</dd>
                </div>
                {review.extra_text ? (
                  <div>
                    <dt className="font-bold">بكلامهم</dt>
                    <dd className="mt-1 border-r-2 border-primary/40 pr-3 text-foreground">
                      «{review.extra_text}»
                    </dd>
                  </div>
                ) : null}
              </dl>
            </article>
          ))}
        </div>
      )}

      <p className="text-sm leading-8 text-muted-foreground">
        الكلام كله منقول من إجابات الكافيهات على{" "}
        <Link to="/reviews" className="font-medium underline underline-offset-4 hover:text-primary">
          صفحة الآراء
        </Link>
        ، ومن غير أي إضافة.
      </p>

      <ReviewsTeaser reviews={reviews} title="كافيهات شاركوا تجربتهم" />

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/reviews", label: "كل آراء الكافيهات" },
          { to: "/cashier", label: "الكاشير والطلبات" },
          { to: "/inventory", label: "المخزون والوصفات والتكلفة" },
          { to: "/reports", label: "التقارير والربح الحقيقي" },
        ]}
      />
    </PageShell>
  );
}
