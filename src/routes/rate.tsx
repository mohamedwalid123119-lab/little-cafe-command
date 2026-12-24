import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Check, MessageCircle, Star } from "lucide-react";

import { PageShell, SITE_ORIGIN } from "@/components/marketing/page-shell";

/**
 * The page a cafe owner opens from WhatsApp to describe their own experience.
 *
 * Why it exists: the only credible proof CAFE OS can publish is a cafe saying,
 * in its own words, what changed. This page collects that in three fixed
 * questions and hands the finished text to WhatsApp, so the cafe sends it from
 * its own phone.
 *
 * There is no backend, no storage and no account: the answers live in the page
 * state and leave only through the WhatsApp link the visitor taps. Keep it that
 * way. The page is noindex: it is a form to hand to one cafe, not a page for a
 * search engine.
 *
 * The rating is the cafe's own: five stars it picks itself, carried into the
 * WhatsApp message as plain text so it survives as words, not as an icon.
 */
const PATH = "/rate";
const TITLE = "قيّم تجربتك مع CAFE OS";
const DESCRIPTION =
  "ثلاثة أسئلة قصيرة لكافيه بيستخدم CAFE OS: إيه اللي كان بيعطلك، وإيه أول حاجة اتغيرت، وهل تنصح بيه.";
const WHATSAPP_NUMBER = "201060286674";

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

function RatePage() {
  const [cafe, setCafe] = useState("");
  const [area, setArea] = useState("");
  const [blocker, setBlocker] = useState("");
  const [blockerOther, setBlockerOther] = useState("");
  const [firstWin, setFirstWin] = useState("");
  const [firstWinOther, setFirstWinOther] = useState("");
  const [recommend, setRecommend] = useState("");
  const [stars, setStars] = useState(0);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);

  const ready =
    stars > 0 &&
    cafe.trim().length > 1 &&
    area.trim().length > 1 &&
    blocker !== "" &&
    firstWin !== "" &&
    recommend !== "" &&
    (blocker !== "حاجة تانية" || blockerOther.trim().length > 1) &&
    (firstWin !== "حاجة تانية" || firstWinOther.trim().length > 1);

  function send() {
    if (!ready) return;
    const lines = [
      "مرحبًا CAFE OS، دي شهادة كافيه:",
      "",
      `الكافيه: ${cafe.trim()}`,
      `المنطقة: ${area.trim()}`,
      "",
      `التقييم: ${stars} من ٥`,
      `قبل CAFE OS، أكتر حاجة كانت بتعطلني: ${
        blocker === "حاجة تانية" ? blockerOther.trim() : blocker
      }`,
      `أول حاجة حسّيت بفرق فيها: ${
        firstWin === "حاجة تانية" ? firstWinOther.trim() : firstWin
      }`,
      `بنصح كافيه تاني بيه: ${recommend}`,
    ];
    if (note.trim()) lines.push("", `كلام إضافي: ${note.trim()}`);
    lines.push("", "موافق إن الكلام ده ينشر على الموقع باسم الكافيه والمنطقة.");
    const url = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join("\n"))}`;
    window.open(url, "_blank", "noopener,noreferrer");
    setSent(true);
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
            className="mt-1 w-full rounded-xl border bg-background px-3 py-2 text-base leading-7"
            placeholder="بالطريقة اللي تحبها، بكلامك"
          />
        </label>

        <p className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm leading-7">
          <strong>قبل ما تبعتها:</strong> كلامك هينشر على الموقع باسم الكافيه والمنطقة، زي ما هو.
        </p>

        <button
          type="button"
          onClick={send}
          disabled={!ready}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-base font-bold text-primary-foreground transition disabled:cursor-not-allowed disabled:opacity-50"
        >
          <MessageCircle className="size-5" />
          ابعتها على واتساب
        </button>

        <p className="text-xs leading-6 text-muted-foreground">
          الزرار بيفتح واتساب على رسالة مجهزة فيها إجاباتك، وإنت اللي بتبعتها من موبايلك. الصفحة دي
          مبتخزنش حاجة ومبتطلبش حساب ولا بريد ولا رقم.
        </p>

        {sent ? (
          <p className="rounded-xl border border-green-600/40 bg-green-600/10 px-4 py-3 text-sm leading-7">
            اتفتح واتساب في تاب جديد. ابعت الرسالة من هناك، ووصلت لنا. شكرًا إنك خدت الدقيقة دي.
          </p>
        ) : null}
      </div>
    </PageShell>
  );
}
