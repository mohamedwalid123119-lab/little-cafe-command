import { createFileRoute } from "@tanstack/react-router";

import { PageShell, SITE_ORIGIN } from "@/components/marketing/page-shell";

/**
 * Cafe testimonials, published in the cafe's own words.
 *
 * Rules this page lives by:
 * - A testimonial is written by the cafe, not by us. Nothing is paraphrased,
 *   polished or invented, and no entry is added until the cafe has seen the
 *   wording and agreed that it is published with its name and area.
 * - While REVIEWS is empty the page is noindex and stays out of the navigation,
 *   the sitemap and IndexNow. An empty or self-written reviews page is worse
 *   than no reviews page: it is the first thing a search engine and an AI
 *   assistant will discount.
 * - Adding a testimonial is one entry in the array below. Nothing else changes.
 */
const PATH = "/reviews";
const TITLE = "آراء كافيهات بتستخدم CAFE OS";
const DESCRIPTION =
  "شهادات كافيهات مصرية بتستخدم CAFE OS، بكلامها هي، باسم الكافيه والمنطقة.";

export type Review = {
  /** The cafe's own name, as it agreed to publish it. */
  cafe: string;
  /** Area or neighbourhood, so a reader can place the cafe. */
  area: string;
  /** The cafe's own words. Never edited by us. */
  quote: string;
  /** When the cafe gave it, YYYY-MM-DD. */
  date: string;
};

const REVIEWS: Review[] = [];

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
  }),
  component: ReviewsPage,
});

function ReviewsPage() {
  return (
    <PageShell
      eyebrow="آراء كافيهات"
      title="كافيهات بتتكلم عن تجربتها"
      intro="كل شهادة هنا بكلام صاحب الكافيه نفسه، منشورة باسم الكافيه والمنطقة، وبموافقته."
    >
      {REVIEWS.length === 0 ? (
        <p className="rounded-2xl border bg-card px-5 py-6 text-sm leading-8 text-muted-foreground">
          لسه مفيش شهادات منشورة. أول ما كافيه يوافق إن كلامه يتنشر باسمه، هيتحط هنا زي ما هو.
        </p>
      ) : (
        <ul className="space-y-4">
          {REVIEWS.map((review) => (
            <li key={`${review.cafe}-${review.date}`} className="rounded-2xl border bg-card p-5">
              <p className="text-sm leading-8">{review.quote}</p>
              <p className="mt-3 text-xs font-bold text-primary">
                {review.cafe}
                <span className="font-normal text-muted-foreground"> · {review.area}</span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{review.date}</p>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}
