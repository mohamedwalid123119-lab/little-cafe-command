import { SITE_ORIGIN } from "@/components/marketing/page-shell";
import { BRAND_NAME } from "@/components/marketing/brand";

/**
 * One place for reading cafe testimonials on the public pages.
 *
 * The rows come from GET /api/reviews, which reads public.cafe_reviews through
 * list_cafe_reviews(): published rows only, never ip_hash. Nothing on the client
 * talks to the table directly.
 *
 * The rules the callers rely on:
 * - an empty list means the page stays out of search (noindex, no schema);
 * - the average and AggregateRating appear only once there are at least two
 *   testimonials, because an average of one is not an average;
 * - everything here is computed from the rows, never typed in by hand.
 */
export type CafeReview = {
  id: string;
  cafe_name: string;
  area: string;
  rating: number;
  q1_before: string;
  q2_first_change: string;
  q3_recommend: string;
  extra_text: string | null;
  created_at: string;
};

export async function loadCafeReviews(): Promise<CafeReview[]> {
  try {
    const response = await fetch(`${SITE_ORIGIN}/api/reviews`);
    if (!response.ok) return [];
    const payload = (await response.json()) as { reviews?: unknown };
    if (!Array.isArray(payload.reviews)) return [];
    return (payload.reviews as CafeReview[]).filter(
      (row) => row && typeof row.cafe_name === "string" && Number(row.rating) >= 1,
    );
  } catch {
    return [];
  }
}

export function averageOf(reviews: CafeReview[]): number {
  if (reviews.length === 0) return 0;
  return reviews.reduce((total, review) => total + Number(review.rating), 0) / reviews.length;
}

/** An average is only announced once at least two cafes have rated. */
export function hasAnnouncedAverage(reviews: CafeReview[]): boolean {
  return reviews.length >= 2;
}

/** schema.org aggregateRating, or null while there is not enough to average. */
export function aggregateRatingOf(reviews: CafeReview[]) {
  if (!hasAnnouncedAverage(reviews)) return null;
  return {
    "@type": "AggregateRating",
    ratingValue: averageOf(reviews).toFixed(1),
    reviewCount: reviews.length,
    bestRating: 5,
    worstRating: 1,
  };
}

/** schema.org Review entries, one per testimonial, in the cafe's own words. */
export function reviewEntriesOf(reviews: CafeReview[]) {
  return reviews.map((review) => ({
    "@type": "Review",
    reviewRating: {
      "@type": "Rating",
      ratingValue: Number(review.rating),
      bestRating: 5,
      worstRating: 1,
    },
    author: { "@type": "Organization", name: review.cafe_name },
    reviewBody: [
      `قبل CAFE OS: ${review.q1_before}`,
      `أول فرق: ${review.q2_first_change}`,
      `ينصح بيه: ${review.q3_recommend}`,
      review.extra_text,
    ]
      .filter(Boolean)
      .join(" · "),
    datePublished: review.created_at.slice(0, 10),
  }));
}

/** Product node carrying the aggregate and the individual reviews. */
export function reviewsProductJsonLd(reviews: CafeReview[]) {
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: BRAND_NAME,
    brand: { "@type": "Brand", name: BRAND_NAME },
    ...(aggregateRatingOf(reviews) ? { aggregateRating: aggregateRatingOf(reviews) } : {}),
    review: reviewEntriesOf(reviews),
  };
}

export function cafesLabel(count: number) {
  if (count === 1) return "كافيه واحد";
  if (count === 2) return "كافيهين";
  if (count <= 10) return `${count} كافيهات`;
  return `${count} كافيه`;
}
