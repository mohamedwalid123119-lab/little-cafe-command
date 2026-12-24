import { ShieldCheck } from "lucide-react";

import { PROOF_SCREENS, PROOF_STATS, REAL_CAFE_LINE, REAL_CAFE_NOTE, reviewCountStat } from "./proof-data";

/**
 * The proof block: real screens of the running system, numbers read from the
 * system itself, and the one honest line about the cafe that runs on it.
 *
 * Deliberately empty-safe: with nothing captured from the live app yet the
 * whole section renders nothing. A promise of proof above an empty box is
 * worse than no section at all, so the copy only talks about screenshots and
 * numbers when they are actually there. See proof-data.ts for the rule.
 */
export function ProofBlock({ id = "proof", reviewCount }: { id?: string; reviewCount?: number }) {
  const reviewStat = reviewCount === undefined ? null : reviewCountStat(reviewCount);
  const stats = reviewStat ? [reviewStat, ...PROOF_STATS] : PROOF_STATS;
  if (PROOF_SCREENS.length === 0 && stats.length === 0) return null;

  return (
    <section id={id} className="scroll-mt-24 border-t bg-muted/30 py-20 md:py-24">
      <div className="mx-auto max-w-7xl px-4 md:px-8">
        <div className="mx-auto mb-12 max-w-2xl text-center">
          <span className="text-sm font-bold text-primary">دليل</span>
          <h2 className="mt-4 text-3xl font-bold leading-relaxed md:text-4xl">
            دليل من جوه النظام نفسه
            <span className="block text-primary">مش كلام تسويق</span>
          </h2>
          <p className="mt-5 leading-8 text-muted-foreground">
            {PROOF_SCREENS.length > 0
              ? "اللقطات دي من شاشات CAFE OS نفسها، والأرقام مقروءة من النظام بعد شغل فعلي عليه — مش رسومات ولا أرقام تقديرية."
              : "الأرقام دي مقروءة من النظام نفسه بعد شغل فعلي عليه، مش أرقام تقديرية."}
          </p>
        </div>

        {stats.length > 0 && (
          <div className="mb-10 grid gap-4 sm:grid-cols-3">
            {stats.map((stat) => (
              <div key={stat.label} className="rounded-2xl border bg-card p-6 text-center">
                <p className="text-3xl font-bold text-primary">{stat.value}</p>
                <p className="mt-2 text-sm text-muted-foreground">{stat.label}</p>
              </div>
            ))}
          </div>
        )}

        {PROOF_SCREENS.length > 0 && (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {PROOF_SCREENS.map((screen) => (
              <figure key={screen.src} className="overflow-hidden rounded-2xl border bg-card">
                <img
                  src={screen.src}
                  alt={screen.alt}
                  loading="lazy"
                  className="w-full border-b object-cover"
                />
                <figcaption className="p-4 text-xs leading-6 text-muted-foreground">
                  {screen.caption}
                </figcaption>
              </figure>
            ))}
          </div>
        )}

        <div className="mt-10 flex flex-col items-center gap-2 rounded-2xl border bg-card p-6 text-center">
          <span className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck className="size-5" />
          </span>
          <p className="text-base font-semibold">{REAL_CAFE_LINE}</p>
          <p className="text-xs leading-6 text-muted-foreground">{REAL_CAFE_NOTE}</p>
        </div>
      </div>
    </section>
  );
}
