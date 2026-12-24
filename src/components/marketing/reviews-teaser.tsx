import { Link } from "@tanstack/react-router";
import { Star } from "lucide-react";

import { toArabicDigits, type CafeReview } from "@/lib/cafe-reviews";

/**
 * A short testimonials block for the marketing pages.
 *
 * Every word here comes from public.cafe_reviews through loadCafeReviews(): the
 * same rows /reviews renders, no hand-written quotes and no duplicated
 * testimonials. With nothing published the block renders nothing at all, so a
 * page never carries an empty section.
 *
 * The aggregate rating stays on /reviews only — one page with the average is
 * cleaner than eight, and search engines want the aggregate where the reviews
 * live.
 */
function Stars({ value, tone }: { value: number; tone: "light" | "dark" }) {
  const filled = tone === "dark" ? "fill-[#d6b45c] text-[#d6b45c]" : "fill-primary text-primary";
  const empty = tone === "dark" ? "text-[#6d5525]" : "text-muted-foreground/40";
  return (
    <span
      dir="ltr"
      className="inline-flex items-center gap-0.5"
      aria-label={`${toArabicDigits(value)} نجوم من ٥`}
    >
      {[1, 2, 3, 4, 5].map((star) => (
        <Star key={star} className={`size-4 ${value >= star ? filled : empty}`} />
      ))}
    </span>
  );
}

/** The one useful line out of a testimonial, in the cafe's own words. */
function usefulLine(review: CafeReview) {
  const extra = (review.extra_text ?? "").trim();
  return extra.length > 0 ? extra : review.q2_first_change;
}

export function ReviewsTeaser({
  reviews,
  tone = "light",
  title = "كافيهات بتستخدم CAFE OS",
  limit = 3,
}: {
  reviews: CafeReview[];
  tone?: "light" | "dark";
  title?: string;
  limit?: number;
}) {
  if (reviews.length === 0) return null;

  const shown = reviews.slice(0, limit);
  const cardClass =
    tone === "dark"
      ? "rounded-2xl border border-[#6d5525] bg-[#171715] p-5"
      : "rounded-2xl border bg-card p-5";
  const headingClass = tone === "dark" ? "text-xl font-bold text-white" : "text-xl font-bold";
  const bodyClass =
    tone === "dark" ? "text-sm leading-8 text-gray-300" : "text-sm leading-8 text-foreground";
  const metaClass = tone === "dark" ? "text-xs font-bold text-[#d6b45c]" : "text-xs font-bold text-primary";
  const linkClass =
    tone === "dark"
      ? "mt-4 inline-block text-sm font-bold text-[#d6b45c] underline underline-offset-4"
      : "mt-4 inline-block text-sm font-bold text-primary underline underline-offset-4";

  return (
    <section aria-label={title}>
      <h2 className={`mb-3 ${headingClass}`}>{title}</h2>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {shown.map((review) => (
          <figure key={review.id} className={cardClass}>
            <Stars value={Number(review.rating)} tone={tone} />
            <blockquote className={`mt-3 ${bodyClass}`}>{usefulLine(review)}</blockquote>
            <figcaption className={`mt-3 ${metaClass}`}>
              {review.cafe_name} · {review.area}
            </figcaption>
          </figure>
        ))}
      </div>
      <Link to="/reviews" className={linkClass}>
        شوف كل الآراء
      </Link>
    </section>
  );
}
