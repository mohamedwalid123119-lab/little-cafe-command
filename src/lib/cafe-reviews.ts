import { createServerFn } from "@tanstack/react-start";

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
  /**
   * Where the testimonial came from: 'public' is the /rate form filled by the
   * cafe itself, 'admin' is a row we recorded while signed in as platform
   * staff. Both are shown on the page; only 'public' rows may enter the
   * average and the AggregateRating, because Google requires a rating in
   * structured data to come from the user. Rows written before the column
   * existed arrive without it and count as 'public'.
   */
  source?: "public" | "admin";
};

/**
 * The testimonials that may enter the average and the schema: the ones the
 * cafes submitted themselves. Admin-recorded rows stay visible as quotes.
 */
export function aggregateEligible(reviews: CafeReview[]): CafeReview[] {
  return reviews.filter((review) => (review.source ?? "public") !== "admin");
}

/**
 * Reads the published testimonials on the server.
 *
 * Why a server function and not fetch("/api/reviews"): the first version fetched
 * the Worker's own /api route from inside the SSR loader. A Worker cannot fetch
 * its own hostname, so the call failed, the loader swallowed it, and the page
 * rendered as empty while the row was in the database. This goes straight to the
 * same SECURITY DEFINER function the API uses, on the server, and TanStack turns
 * it into an RPC for client-side navigation.
 */
export const loadCafeReviews = createServerFn({ method: "GET" }).handler(
  async (): Promise<CafeReview[]> => {
    const url = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
    const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!url || !key) {
      console.error("reviews: SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is not set");
      return [];
    }
    try {
      const response = await fetch(`${url}/rest/v1/rpc/list_cafe_reviews`, {
        method: "POST",
        headers: { "content-type": "application/json", apikey: key },
        body: JSON.stringify({ p_limit: 100 }),
      });
      if (!response.ok) {
        console.error("reviews: list_cafe_reviews failed", response.status);
        return [];
      }
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows)) return [];
      return (rows as CafeReview[]).filter(
        (row) => row && typeof row.cafe_name === "string" && Number(row.rating) >= 1,
      );
    } catch (error) {
      console.error("reviews: list_cafe_reviews threw", error);
      return [];
    }
  },
);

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
    alternateName: ["كوفي أو إس", "كافيه أو إس", "Cafe OS Egypt"],
    brand: { "@type": "Brand", name: BRAND_NAME },
    ...(aggregateRatingOf(aggregateEligible(reviews))
      ? { aggregateRating: aggregateRatingOf(aggregateEligible(reviews)) }
      : {}),
    review: reviewEntriesOf(reviews),
  };
}

const ARABIC_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];

/**
 * Arabic-Indic digits for anything a person reads. Latin digits next to Arabic
 * words get reordered by bidi (a "5.0 من 5.0" line reads backwards), so every
 * human-facing number on the reviews surface goes through here.
 */
export function toArabicDigits(value: number | string): string {
  return String(value).replace(/[0-9]/g, (digit) => ARABIC_DIGITS[Number(digit)]);
}

/**
 * The average, in words a person reads: Arabic-Indic digits, no decimal point.
 * Rounded to the nearest star so the line never carries a bidi-unsafe "4.5".
 */
export function starsLabel(value: number): string {
  const rounded = Math.min(5, Math.max(1, Math.round(value)));
  return `${toArabicDigits(rounded)} نجوم من ٥`;
}

export function cafesLabel(count: number) {
  if (count === 1) return "كافيه واحد";
  if (count === 2) return "كافيهين";
  if (count <= 10) return `${toArabicDigits(count)} كافيهات`;
  return `${toArabicDigits(count)} كافيه`;
}
