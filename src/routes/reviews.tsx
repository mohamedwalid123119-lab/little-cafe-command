import { createFileRoute } from "@tanstack/react-router";
import { BadgeCheck, Star } from "lucide-react";

import { PageShell, SITE_ORIGIN } from "@/components/marketing/page-shell";
import { BRAND_NAME } from "@/components/marketing/brand";

/**
 * Cafe testimonials, published in the cafe's own words and with its own rating.
 *
 * Rules this page lives by:
 * - A testimonial and its stars come from the cafe, through /rate. Nothing is
 *   paraphrased, polished or invented, and no entry is added until the cafe has
 *   seen the wording and agreed that it is published with its name and area.
 * - While REVIEWS is empty the page is noindex, carries no structured data and
 *   stays out of the navigation, the sitemap and IndexNow. An empty or
 *   self-written reviews page is worse than no reviews page: it is the first
 *   thing a search engine and an AI assistant will discount.
 * - Two kinds of testimonial are accepted, and both are real cafes:
 *   (a) a cafe running on CAFE OS: set `verifiedOrders` to the order count we
 *       read from the database on `verifiedOn`, and the card shows our badge
 *       "كافيه شغال على السيستم";
 *   (b) a real cafe that is not on the system: set only `verifiedOn` (the date we
 *       confirmed the cafe exists and gave the words). The card shows the name
 *       and area with no badge, because the badge would be false.
 *   A cafe that is not on the system never carries the badge.
 * - Praise with nothing specific in it ("نظام ممتاز" and no more) is not
 *   published: a useful testimonial names what was blocking the cafe or a number
 *   that changed.
 * - Only testimonials from cafes with real orders feed the average and the
 *   Review/AggregateRating JSON-LD, and only once there are at least two of them.
 *   A single rated testimonial is shown on its own with no average, because an
 *   average of one is not an average. Testimonials without orders are shown with
 *   their stars but stay out of the announced average. No rating is ever typed in
 *   by hand.
 * - Adding a testimonial is one entry in the array below. Nothing else changes.
 */
const PATH = "/reviews";
const TITLE = "آراء كافيهات بتستخدم CAFE OS";
const DESCRIPTION =
  "شهادات كافيهات مصرية بتستخدم CAFE OS، بكلامها هي، باسم الكافيه والمنطقة، وبتقييمها هي.";

export type Review = {
  /** The cafe's own name, as it agreed to publish it. */
  cafe: string;
  /** Area or neighbourhood, so a reader can place the cafe. */
  area: string;
  /** The cafe's own words. Never edited by us. */
  quote: string;
  /** The stars the cafe gave on /rate, 1 to 5. */
  stars: number;
  /** When the cafe gave it, YYYY-MM-DD. */
  date: string;
  /** Orders on CAFE OS when we checked. Omit for a real cafe that is not on the system. */
  verifiedOrders?: number;
  /** The date we confirmed the cafe and its words, YYYY-MM-DD. */
  verifiedOn: string;
};

const REVIEWS: Review[] = [];

/** Only cafes with real orders count towards the announced average. */
const ratedReviews = REVIEWS.filter((review) => (review.verifiedOrders ?? 0) > 0);
const hasAverage = ratedReviews.length >= 2;
const average = hasAverage
  ? ratedReviews.reduce((total, review) => total + review.stars, 0) / ratedReviews.length
  : 0;

/** Our badge, only where it is true: the cafe really runs on CAFE OS. */
function isRunningOnSystem(review: Review) {
  return (review.verifiedOrders ?? 0) > 0;
}

function cafesLabel(count: number) {
  if (count === 1) return "كافيه واحد";
  if (count === 2) return "كافيهين";
  if (count <= 10) return `${count} كافيهات`;
  return `${count} كافيه`;
}

function Stars({ value, className = "size-4" }: { value: number; className?: string }) {
  return (
    <span dir="ltr" className="inline-flex items-center gap-0.5" aria-label={`${value} من ٥`}>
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

export const Route = createFileRoute("/reviews")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      ...(REVIEWS.length === 0
        ? [{ name: "robots", content: "noindex, nofollow" }]
        : [
            { property: "og:title", content: TITLE },
            { property: "og:description", content: DESCRIPTION },
            { property: "og:url", content: `${SITE_ORIGIN}${PATH}` },
          ]),
    ],
    links: REVIEWS.length === 0 ? [] : [{ rel: "canonical", href: `${SITE_ORIGIN}${PATH}` }],
    scripts:
      REVIEWS.length === 0
        ? []
        : [
            {
              type: "application/ld+json",
              children: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "Product",
                name: BRAND_NAME,
                brand: { "@type": "Brand", name: BRAND_NAME },
                ...(hasAverage
                  ? {
                      aggregateRating: {
                        "@type": "AggregateRating",
                        ratingValue: average.toFixed(1),
                        reviewCount: ratedReviews.length,
                        bestRating: 5,
                        worstRating: 1,
                      },
                    }
                  : {}),
                review: REVIEWS.map((review) => ({
                  "@type": "Review",
                  reviewRating: {
                    "@type": "Rating",
                    ratingValue: review.stars,
                    bestRating: 5,
                    worstRating: 1,
                  },
                  author: { "@type": "Organization", name: review.cafe },
                  reviewBody: review.quote,
                  datePublished: review.date,
                })),
              }),
            },
          ],
  }),
  component: ReviewsPage,
});

function ReviewsPage() {
  return (
    <PageShell
      eyebrow="آراء كافيهات"
      title="كافيهات بتتكلم عن تجربتها"
      intro="كل شهادة هنا بكلام صاحب الكافيه نفسه وبتقييمه هو، منشورة باسم الكافيه والمنطقة، وبموافقته."
    >
      {REVIEWS.length === 0 ? (
        <p className="rounded-2xl border bg-card px-5 py-6 text-sm leading-8 text-muted-foreground">
          لسه مفيش شهادات منشورة. أول ما كافيه يوافق إن كلامه يتنشر باسمه، هيتحط هنا زي ما هو.
        </p>
      ) : (
        <div className="space-y-6">
          {hasAverage ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card px-5 py-4">
              <span className="text-2xl font-bold">{average.toFixed(1)}</span>
              <Stars value={Math.round(average)} className="size-5" />
              <span className="text-sm text-muted-foreground">
                من ٥ · من {cafesLabel(ratedReviews.length)}
              </span>
            </div>
          ) : null}

          <ul className="space-y-4">
            {REVIEWS.map((review) => (
              <li key={`${review.cafe}-${review.date}`} className="rounded-2xl border bg-card p-5">
                <Stars value={review.stars} />
                <p className="mt-3 text-sm leading-8">{review.quote}</p>
                <p className="mt-3 text-xs font-bold text-primary">
                  {review.cafe}
                  <span className="font-normal text-muted-foreground"> · {review.area}</span>
                </p>
                {isRunningOnSystem(review) ? (
                  <p className="mt-2 flex items-center gap-1 text-xs font-semibold text-green-700 dark:text-green-500">
                    <BadgeCheck className="size-4" />
                    كافيه شغال على السيستم
                  </p>
                ) : null}
                <p className="mt-1 text-xs text-muted-foreground">{review.date}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </PageShell>
  );
}
