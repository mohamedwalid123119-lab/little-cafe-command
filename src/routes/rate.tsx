import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Check, Send, Star } from "lucide-react";

import { PageShell, SITE_ORIGIN } from "@/components/marketing/page-shell";

/**
 * The page a cafe owner opens from WhatsApp to rate CAFE OS and describe its own
 * experience.
 *
 * Why it exists: the only credible proof CAFE OS can publish is a cafe saying, in
 * its own words, what changed. The answers go to POST /api/reviews, which stores
 * them in public.cafe_reviews and returns the id; /reviews reads them back.
 *
 * The rating is the cafe's own: five stars it picks itself, required before the
 * form can be sent. Nothing here writes a testimonial on the cafe's behalf.
 */
const PATH = "/rate";
const TITLE = "قيّم تجربتك مع CAFE OS";
const DESCRIPTION =
  "ثلاثة أسئلة قصيرة لكافيه بيستخدم CAFE OS: إيه اللي كان بيعطلك، وإيه أول حاجة اتغيرت، وهل تنصح بيه.";

const BLOCKERS = ["تكلفة الكوب", "المخزون والهالك", "الزحمة والطلبات", "حاجة تانية"];
const FIRST_WINS = [
  "مكسبي الحقيقي",
  "الطلبات أسرع",
  "الشيشة منفصلة",
  "الوردية بتتقفل أسرع",
  "حاجة تانية",
];
const RECOMMEND = ["أيوه", "أيوه بتحفظ", "لأ"];

export const Route = createFileRoute("/rate")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:url", content: `${SITE_ORIGIN}${PATH}` },
    ],
  }),
  component: RatePage,
});

function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-bold leading-7">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => {
          const active = value === option;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option)}
              className={`flex min-h-11 items-center justify-between gap-2 rounded-xl border px-4 py-3 text-right text-sm transition ${
                active
                  ? "border-primary bg-primary/10 font-bold text-primary"
                  : "border-border bg-card text-foreground hover:border-primary/40"
              }`}
            >
              <span>{option}</span>
              {active ? <Check className="size-4 shrink-0" /> : null}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The same answers, ready to send by hand when the button cannot reach the API. */
function whatsappFallback(input: {
  cafe: string;
  area: string;
  stars: number;
  q1: string;
  q2: string;
  q3: string;
  extra: string;
}) {
  const lines = [
    "مرحبًا CAFE OS، دي شهادة كافيه:",
    "",
    `الكافيه: ${input.cafe || "-"}`,
    `المنطقة: ${input.area || "-"}`,
    "",
    `التقييم: ${input.stars} من ٥`,
    `قبل CAFE OS، أكتر حاجة كانت بتعطلني: ${input.q1 || "-"}`,
    `أول حاجة حسّيت بفرق فيها: ${input.q2 || "-"}`,
    `بنصح كافيه تاني بيه: ${input.q3 || "-"}`,
  ];
  if (input.extra) lines.push("", `كلام إضافي: ${input.extra}`);
  lines.push("", "موافق إن الكلام ده ينشر على الموقع باسم الكافيه والمنطقة.");
  return `https://wa.me/201060286674?text=${encodeURIComponent(lines.join("\n"))}`;
}

function RatePage() {
  const [cafe, setCafe] = useState("");
  const [area, setArea] = useState("");
  const [blocker, setBlocker] = useState("");
  const [blockerOther, setBlockerOther] = useState("");
  const [firstWin, setFirstWin] = useState("");
  const [firstWinOther, setFirstWinOther] = useState("");
  const [recommend, setRecommend] = useState("");
  const [note, setNote] = useState("");
  const [stars, setStars] = useState(0);
  // Honeypot: off-screen, never announced, never focusable, and named so a
  // password manager has no reason to fill it. A filled value stores the entry as
  // hidden instead of losing it.
  const [companyUrlConfirm, setCompanyUrlConfirm] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState("");

  const ready =
    stars > 0 &&
    cafe.trim().length > 1 &&
    area.trim().length > 1 &&
    blocker !== "" &&
    firstWin !== "" &&
    recommend !== "" &&
    (blocker !== "حاجة تانية" || blockerOther.trim().length > 1) &&
    (firstWin !== "حاجة تانية" || firstWinOther.trim().length > 1);

  async function send() {
    if (!ready || state === "sending") return;
    setState("sending");
    setError("");
    try {
      const response = await fetch("/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cafeName: cafe.trim(),
          area: area.trim(),
          rating: stars,
          q1: blocker === "حاجة تانية" ? blockerOther.trim() : blocker,
          q2: firstWin === "حاجة تانية" ? firstWinOther.trim() : firstWin,
          q3: recommend,
          extra: note.trim(),
          company_url_confirm: companyUrlConfirm,
        }),
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        reason?: string;
      } | null;
      if (response.ok && result?.ok) {
        setState("done");
        return;
      }
      setState("idle");
      setError(
        result?.reason === "rate_limited"
          ? "وصلت الحد الأقصى من الشبكة دي النهاردة. جرب تاني بكرة."
          : "الإرسال ماحصلش. راجع البيانات وجرب تاني.",
      );
    } catch {
      setState("idle");
      setError("الشبكة قطعت. جرب تاني.");
    }
  }

  const fallbackInput = {
    cafe: cafe.trim(),
    area: area.trim(),
    stars,
    q1: blocker === "حاجة تانية" ? blockerOther.trim() : blocker,
    q2: firstWin === "حاجة تانية" ? firstWinOther.trim() : firstWin,
    q3: recommend,
    extra: note.trim(),
  };

  if (state === "done") {
    return (
      <PageShell
        eyebrow="شهادة كافيه"
        title="وصلت، شكرًا"
        intro="شهادتك اتسجلت، وهتظهر على صفحة الآراء باسم الكافيه والمنطقة."
      >
        <div className="rounded-2xl border bg-card p-6 text-sm leading-8">
          <p className="flex items-center gap-2 font-bold text-primary">
            <Check className="size-5" />
            تم التسجيل
          </p>
          <p className="mt-2 text-muted-foreground">
            لو حابب تعدّل حاجة، ابعت لمحمد على واتساب وهنظبطها. شكرًا إنك خدت الدقيقة دي.
          </p>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow="شهادة كافيه"
      title="قولنا إيه اللي اتغير في كافيهك"
      intro="ثلاثة أسئلة، دقيقة واحدة. كلامك إنت، مش كلامنا، وبننشره زي ما هو."
    >
      <div className="space-y-6 rounded-2xl border bg-card p-4 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-bold">اسم الكافيه</span>
            <input
              value={cafe}
              onChange={(event) => setCafe(event.target.value)}
              maxLength={80}
              className="mt-1 min-h-11 w-full rounded-xl border bg-background px-3 py-2 text-base"
              placeholder="اسم الكافيه زي ما تحب يظهر"
              autoComplete="organization"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-bold">المنطقة</span>
            <input
              value={area}
              onChange={(event) => setArea(event.target.value)}
              maxLength={80}
              className="mt-1 min-h-11 w-full rounded-xl border bg-background px-3 py-2 text-base"
              placeholder="مثال: الجيزة، الدقي"
              autoComplete="address-level2"
            />
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-bold leading-7">تقييمك للسيستم من ٥ نجوم</legend>
          <div dir="ltr" className="flex items-center justify-end gap-1">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                aria-label={`${value} من ٥`}
                aria-pressed={stars >= value}
                onClick={() => setStars(value)}
                className="rounded-lg p-1 transition hover:scale-105"
              >
                <Star
                  className={
                    stars >= value
                      ? "size-9 fill-primary text-primary"
                      : "size-9 text-muted-foreground/50"
                  }
                />
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {stars > 0 ? `اخترت ${stars} من ٥` : "اختار من ١ لـ٥ نجوم"}
          </p>
        </fieldset>

        <Choice
          label="١) قبل CAFE OS، إيه كان أكتر حاجة بتعطلك؟"
          options={BLOCKERS}
          value={blocker}
          onChange={setBlocker}
        />
        {blocker === "حاجة تانية" ? (
          <input
            value={blockerOther}
            onChange={(event) => setBlockerOther(event.target.value)}
            maxLength={120}
            className="min-h-11 w-full rounded-xl border bg-background px-3 py-2 text-base"
            placeholder="اكتبها في سطر"
          />
        ) : null}

        <Choice
          label="٢) إيه أول حاجة حسّيت بفرق فيها؟"
          options={FIRST_WINS}
          value={firstWin}
          onChange={setFirstWin}
        />
        {firstWin === "حاجة تانية" ? (
          <input
            value={firstWinOther}
            onChange={(event) => setFirstWinOther(event.target.value)}
            maxLength={120}
            className="min-h-11 w-full rounded-xl border bg-background px-3 py-2 text-base"
            placeholder="اكتبها في سطر"
          />
        ) : null}

        <Choice
          label="٣) تنصح كافيه تاني بيه؟"
          options={RECOMMEND}
          value={recommend}
          onChange={setRecommend}
        />

        <label className="block space-y-1 text-sm">
          <span className="font-bold">أي كلام تحب تضيفه (اختياري)</span>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={4}
            maxLength={400}
            className="mt-1 w-full rounded-xl border bg-background px-3 py-2 text-base leading-7"
            placeholder="بالطريقة اللي تحبها، بكلامك"
          />
        </label>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-[9999px] top-auto h-0 w-0 overflow-hidden"
        >
          <label htmlFor="company_url_confirm">Company URL confirmation</label>
          <input
            id="company_url_confirm"
            name="company_url_confirm"
            tabIndex={-1}
            autoComplete="off"
            value={companyUrlConfirm}
            onChange={(event) => setCompanyUrlConfirm(event.target.value)}
          />
        </div>

        <p className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm leading-7">
          <strong>قبل ما تبعتها:</strong> كلامك هينشر على الموقع باسم الكافيه والمنطقة، زي ما هو.
        </p>

        <button
          type="button"
          onClick={() => void send()}
          disabled={!ready || state === "sending"}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-base font-bold text-primary-foreground transition disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="size-5" />
          {state === "sending" ? "بتبعت..." : "ابعتها"}
        </button>

        {error ? (
          <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm leading-7">
            {error}{" "}
            <a
              href={whatsappFallback(fallbackInput)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-bold underline underline-offset-4"
            >
              أو ابعتها على واتساب
            </a>
          </p>
        ) : null}

        <p className="text-center text-xs text-muted-foreground">
          لو الزرار مش شغال،{" "}
          <a
            href={whatsappFallback(fallbackInput)}
            target="_blank"
            rel="noopener noreferrer"
            className="font-bold underline underline-offset-4"
          >
            ابعتها على واتساب
          </a>
        </p>

        <p className="text-xs leading-6 text-muted-foreground">
          بنسجل الاسم والمنطقة والتقييم وإجاباتك بس. مفيش بريد ولا رقم، ومفيش تتبع.
        </p>
      </div>
    </PageShell>
  );
}
