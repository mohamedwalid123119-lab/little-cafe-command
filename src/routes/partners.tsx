import { createFileRoute, Link } from "@tanstack/react-router";
import { MessageCircle, Mail } from "lucide-react";

import { Faq, PageShell, RelatedLinks, SITE_ORIGIN, breadcrumbStructuredData, faqStructuredData } from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

const PATH = "/partners";
const TITLE = "شراكة CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "شراكة CAFE OS، نظام كافيهات مصر: مندوب بالعمولة بيعرض النظام على الكافيهات، ومورّد أو شريك توزيع بيوصله لعملائه. العمولة بتتفق عليها قبل ما تبدأ، والتواصل واتساب أو إيميل.";

/** The owner's own number, given for partner enquiries. */
const WHATSAPP_NUMBER = "201060286674";
const WHATSAPP_DISPLAY = "01060286674";
const WHATSAPP_MESSAGE = "عايز أعرف تفاصيل الشراكة مع CAFE OS";
const WHATSAPP_LINK = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(WHATSAPP_MESSAGE)}`;
const CONTACT_EMAIL = "eaglegroup20001@gmail.com";

const TRACKS = [
  {
    title: "مندوب بالعمولة",
    who: "بتعرف كافيهات، أو بتتحرك في وسط أصحاب الكافيهات.",
    body: "بتعرض CAFE OS على كافيه، بتظبطله تجربة ٧ أيام على شغله الحقيقي، وبتتابع معاه لحد ما يقرر. عمولتك بتتفق عليها معانا قبل ما تبدأ، وبتتحدد حسب الاتفاق وحجم الشغل، مش رقم ثابت على الصفحة دي.",
    gets: [
      "ديمو جاهز بكافيه تجريبي تعرض عليه النظام",
      "مواد جاهزة: صفحات النظام والأسعار والمقارنات والريلز",
      "دعم فني أثناء التجربة، وإحنا معاك في الاجتماع لو احتجت",
    ],
  },
  {
    title: "مورّد أو شريك توزيع",
    who: "بتورد لكافيهات، أو بتبيع أنظمة وحلول وبتعايز تضيف CAFE OS لعرضك.",
    body: "بنمشي معاك كشريك: بنجهزك على النظام وبنحدد سوا شكل التوزيع والأسعار اللي بتعرضها، وبنكتب الاتفاق قبل ما تبدأ.",
    gets: [
      "تدريب على النظام عشان تعرضه بنفسك",
      "دعم فني لعملائك في فترة التجربة",
      "اتفاق مكتوب بيحدد دورك ودورنا قبل أول كافيه",
    ],
  },
];

const STEPS = [
  { n: "١", t: "كلّمنا", d: "واتساب أو إيميل، قوللنا بتشتغل إزاي وعندك كام كافيه." },
  { n: "٢", t: "نتفق", d: "بنحدد الشكل والعمولة أو شروط التوزيع، وبنكتبهم قبل ما تبدأ." },
  { n: "٣", t: "نبدأ", d: "بنفتحلك ديمو، وبنمشي أول كافيه معاك خطوة بخطوة." },
];

const FAQS = [
  {
    q: "العمولة كام؟",
    a: "العمولة بتتفق عليها مع صاحب المنتج قبل ما تبدأ، وبتتحدد حسب الشكل وحجم الشغل. مش بنكتب رقم على الصفحة لأن الرقم بيتظبط في الاتفاق مش قبلها.",
  },
  {
    q: "في أسعار للكافيهات على الصفحة دي؟",
    a: "لأ. أسعار الاشتراك للكافيهات مكتوبة في صفحة الأسعار، والصفحة دي عن الشراكة بس.",
  },
  {
    q: "محتاج خبرة في الأنظمة؟",
    a: "لأ. بنجهزك على النظام وبنمشي معاك أول كافيه. اللي محتاجينه إنك تكون بتتعامل مع كافيهات وبتفهم شغلهم.",
  },
  {
    q: "الشراكة حصرية؟",
    a: "بتتفق في الاتفاق نفسه، مش تلقائيًا. لو محتاج حصرية في منطقة، قولها في أول كلام.",
  },
];

export const Route = createFileRoute("/partners")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:site_name", content: BRAND_SEARCH },
      { property: "og:type", content: "article" },
      { property: "og:locale", content: "ar_EG" },
      { property: "og:url", content: `${SITE_ORIGIN}${PATH}` },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [{ rel: "canonical", href: `${SITE_ORIGIN}${PATH}` }],
    scripts: [
      { type: "application/ld+json", children: JSON.stringify(faqStructuredData(FAQS)) },
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("الشراكة", PATH)) },
    ],
  }),
  loader: async () => loadCafeReviews(),
  component: PartnersPage,
});

function PartnersPage() {
  return (
    <PageShell
      eyebrow="الشراكة"
      title="شراكة CAFE OS"
      intro={`${BRAND_LEGAL}: بنوسّع CAFE OS بمندوبين وشركاء توزيع بيعرفوا الكافيهات. الشغل واضح من الأول: إنت بتعرض النظام، وإحنا بنجهزك وبنمشي معاك، والعمولة بتتفق عليها قبل ما تبدأ.`}
    >
      <ReviewsTeaser reviews={Route.useLoaderData()} />
      <section>
        <h2 className="mb-4 text-xl font-bold">فيه مسارين للشراكة</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {TRACKS.map((track) => (
            <div key={track.title} className="rounded-2xl border bg-card/60 p-5">
              <h3 className="mb-1 text-base font-bold">{track.title}</h3>
              <p className="mb-3 text-xs text-muted-foreground">{track.who}</p>
              <p className="mb-3 text-sm leading-7">{track.body}</p>
              <ul className="space-y-2 text-sm leading-7 text-muted-foreground">
                {track.gets.map((item) => (
                  <li key={item} className="flex gap-2">
                    <span className="text-primary">•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-bold">إزاي بتبدأ</h2>
        <ol className="space-y-3">
          {STEPS.map((step) => (
            <li key={step.n} className="flex gap-3 rounded-xl border p-4">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                {step.n}
              </span>
              <span>
                <span className="block text-sm font-bold">{step.t}</span>
                <span className="block text-sm leading-7 text-muted-foreground">{step.d}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">نتكلم؟</h2>
        <p className="mb-4 text-sm leading-8 text-muted-foreground">
          أسرع طريق واتساب. لو مش بتحب الواتساب، ابعت إيميل وفيه نفس الكلام.
        </p>
        <div className="flex flex-wrap gap-3">
          <a
            href={WHATSAPP_LINK}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground hover:opacity-90"
          >
            <MessageCircle className="size-4" />
            واتساب {WHATSAPP_DISPLAY}
          </a>
          <a
            href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("شراكة CAFE OS")}`}
            className="inline-flex items-center gap-2 rounded-full border px-5 py-3 text-sm font-semibold hover:text-primary"
          >
            <Mail className="size-4" />
            <span dir="ltr">{CONTACT_EMAIL}</span>
          </a>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          الزرار بيفتح واتساب برسالة جاهزة: «{WHATSAPP_MESSAGE}».
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">قبل ما تبدأ</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          مفيش وعد بأرقام مكسب على الصفحة دي. اللي بتاخده على كافيه بيكمل معانا
          بيتفق عليه كتابة قبل ما تعرض النظام على أول كافيه، والاتفاق هو اللي
          بيحدد العمولة أو شروط التوزيع. أسعار الاشتراك للكافيهات موجودة في{" "}
          <Link to="/pricing" className="font-semibold text-primary underline underline-offset-4">
            صفحة الأسعار
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/system", label: "السيستم كله إيه" },
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/works-with", label: "بيشتغل مع إيه" },
          { to: "/calculator", label: "حاسبة تكلفة الكوب" },
        ]}
      />
    </PageShell>
  );
}
