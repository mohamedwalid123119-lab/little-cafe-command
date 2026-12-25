import { createFileRoute } from "@tanstack/react-router";
import { Star } from "lucide-react";

import { PageShell, SITE_ORIGIN } from "@/components/marketing/page-shell";
import { BRAND_LEGAL } from "@/components/marketing/brand";
import {
  aggregateEligible,
  averageOf,
  cafesLabel,
  hasAnnouncedAverage,
  loadCafeReviews,
  reviewsProductJsonLd,
  starsLabel,
  toArabicDigits,
} from "@/lib/cafe-reviews";

/**
 * Cafe testimonials, read from public.cafe_reviews through GET /api/reviews.
 *
 * Rules this page lives by:
 * - Every testimonial was written by a real cafe on /rate, in its own words,
 *   dialect included. Nothing is paraphrased, polished or corrected.
 * - Rows with status 'hidden' never reach this page: the read function only
 *   returns 'published'. Hiding one is a status change in the database, no deploy.
 * - While nothing is published the page is noindex and carries no structured
 *   data, and it stays out of the sitemap. With testimonials it is indexable on
 *   its own, and /reviews belongs in public/sitemap.xml at that point.
 * - The average and AggregateRating are computed from the rows rendered here, and
 *   only once at least two cafes have rated.
 * - The page renders its testimonials as server HTML, so a crawler that does not
 *   run JavaScript still reads every word.
 */
const PATH = "/reviews";
const TITLE = "آراء كافيهات عن CAFE\u00A0OS — نظام إدارة كافيهات مصري";
const DESCRIPTION =
  "شهادات كافيهات مصرية بتستخدم CAFE OS، بكلامها هي، باسم الكافيه والمنطقة، وبتقييمها هي.";

export const Route = createFileRoute("/reviews")({
  loader: async () => loadCafeReviews(),
  head: ({ loaderData }) => {
    const reviews = loaderData ?? [];
    return {
      meta: [
        { title: TITLE },
        { name: "description", content: DESCRIPTION },
        ...(reviews.length === 0
          ? [{ name: "robots", content: "noindex, nofollow" }]
          : [
              { property: "og:title", content: TITLE },
              { property: "og:description", content: DESCRIPTION },
              { property: "og:url", content: `${SITE_ORIGIN}${PATH}` },
              { property: "og:type", content: "article" },
              { property: "og:locale", content: "ar_EG" },
            ]),
      ],
      links: reviews.length === 0 ? [] : [{ rel: "canonical", href: `${SITE_ORIGIN}${PATH}` }],
      scripts:
        reviews.length === 0
          ? []
          : [
              {
                type: "application/ld+json",
                children: JSON.stringify(reviewsProductJsonLd(reviews)),
              },
            ],
    };
  },
  component: ReviewsPage,
});

function Stars({ value, className = "size-4" }: { value: number; className?: string }) {
  return (
    <span dir="ltr" className="inline-flex items-center gap-0.5" aria-label={`${toArabicDigits(value)} نجوم من ٥`}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          className={
            value >= star
              ? `${className} fill-primary text-primary`
              : `${className} text-muted-foreground/40`
          }
        />
      ))}
    </span>
  );
}

function ReviewsPage() {
  const reviews = Route.useLoaderData();
  // The average only counts the testimonials the cafes submitted themselves.
  const rated = aggregateEligible(reviews);
  const showAverage = hasAnnouncedAverage(rated);

  return (
    <PageShell
      eyebrow="آراء كافيهات"
      title={"آراء كافيهات عن CAFE\u00A0OS"}
      intro={
        reviews.length === 0
          ? `${BRAND_LEGAL}، نظام كافيهات مصري. كل شهادة هنا بتتنشر بكلام صاحب الكافيه نفسه وبتقييمه هو، باسم الكافيه والمنطقة.`
          : showAverage
            ? `${BRAND_LEGAL}، نظام كافيهات مصري. ${cafesLabel(reviews.length)} شاركوا تجربتهم، والمتوسط محسوب على ${cafesLabel(rated.length)} قدّموا رأيهم بأنفسهم: ${starsLabel(averageOf(rated))}. الكلام بكلامهم زي ما هو.`
            : `${BRAND_LEGAL}، نظام كافيهات مصري. ${cafesLabel(reviews.length)} شارك تجربته، بكلامه زي ما هو.`
      }
    >
      {reviews.length === 0 ? (
        <p className="rounded-2xl border bg-card px-5 py-6 text-sm leading-8 text-muted-foreground">
          لسه مفيش شهادات منشورة. أول ما كافيه يوافق إن كلامه يتنشر باسمه، هيتحط هنا زي ما هو.
        </p>
      ) : (
        <div className="space-y-6">
          {showAverage ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card px-5 py-4">
              <span className="text-2xl font-bold">{starsLabel(averageOf(rated))}</span>
              <Stars value={Math.round(averageOf(rated))} className="size-5" />
              <span className="text-sm text-muted-foreground">من {cafesLabel(rated.length)}</span>
            </div>
          ) : null}

          <ul className="space-y-4">
            {reviews.map((review) => (
              <li key={review.id} className="rounded-2xl border bg-card p-5">
                <Stars value={Number(review.rating)} />
                <dl className="mt-3 space-y-1 text-sm leading-8">
                  <div>
                    <dt className="inline font-bold">قبل CAFE OS: </dt>
                    <dd className="inline">{review.q1_before}</dd>
                  </div>
                  <div>
                    <dt className="inline font-bold">أول فرق: </dt>
                    <dd className="inline">{review.q2_first_change}</dd>
                  </div>
                  <div>
                    <dt className="inline font-bold">ينصح بيه: </dt>
                    <dd className="inline">{review.q3_recommend}</dd>
                  </div>
                </dl>
                {review.extra_text ? (
                  <p className="mt-3 border-r-2 border-primary/40 pr-3 text-sm leading-8">
                    {review.extra_text}
                  </p>
                ) : null}
                <p className="mt-3 text-xs font-bold text-primary">
                  {review.cafe_name}
                  <span className="font-normal text-muted-foreground"> · {review.area}</span>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {review.created_at.slice(0, 10)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </PageShell>
  );
}
