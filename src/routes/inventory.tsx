import { createFileRoute } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

const PATH = "/inventory";
const TITLE = "إدارة مخزون الكافيه والوصفات وتكلفة الكوب | CAFE OS — نظام كافيهات مصر";
const DESCRIPTION = "مخزون كافيه بالكيلو والجرام، وصفات لكل منتج، تكلفة الكوب من الخامات الفعلية، جرد وحركات وهالك، وفواتير شراء بتحدّث المخزون والتكلفة مع بعض.";

const FAQS = [
  {
    q: "النظام بيحسب تكلفة الكوب إزاي؟",
    a: "من ريسبي المنتج وأسعار الخامات الفعلية اللي اتسجلت في فواتير الشراء، مش من رقم تقديري.",
  },
  {
    q: "ينفع أعمل جرد وأنا شغال؟",
    a: "أيوه، الجرد بيتم بشكل جدول، والنظام بيسجل الحركات والفرق بين المسجل والفعلي.",
  },
  {
    q: "الخامات بوحدات مختلفة؟",
    a: "أيوه، كل خامة بوحدتها، والنظام بيحوّل بين الكيلو والجرام واللتر والمل في الوصفة.",
  },
];

export const Route = createFileRoute("/inventory")({
  loader: async () => loadCafeReviews(),
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "article" },
      { property: "og:locale", content: "ar_EG" },
      { property: "og:url", content: `${SITE_ORIGIN}${PATH}` },
    ],
    links: [{ rel: "canonical", href: `${SITE_ORIGIN}${PATH}` }],
    scripts: [
      { type: "application/ld+json", children: JSON.stringify(faqStructuredData(FAQS)) },
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("المخزون والوصفات", PATH)) },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <PageShell eyebrow="المخزون" title="المخزون والوصفات وتكلفة الكوب في كافيهك" intro="CAFE OS من Eagle Group — نظام تشغيل الكافيهات في مصر. من الوصفة للتكلفة، من المخزون للأرباح: الصفحة دي بتشرح إزاي الرقم اللي بتشوفه على الشاشة هو نفس الرقم اللي اتصرف في المخزن.">
      <section>
        <h2 className="mb-3 text-xl font-bold">الخامات والوحدات</h2>
        <p className="text-sm leading-8 text-muted-foreground">كل خامة بتتسجل بوحدتها (كيلو، جرام، لتر، مل، عبوة) بسعر شرائها، والنظام بيحوّل بين الوحدات في الوصفة، فمش محتاج تحسب بنفسك.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">فاتورة شراء واحدة، ثلاث نتايج</h2>
        <p className="text-sm leading-8 text-muted-foreground">لما بتسجل فاتورة مشتريات: المخزون بيزيد، وتكلفة الخامة بتتحدّث، والمصروف بيتسجل. الثلاثة من نفس الفاتورة، فمفيش رقمين مختلفين لنفس الشراء.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الريسبي: من المنيو للتكلفة</h2>
        <p className="text-sm leading-8 text-muted-foreground">كل منتج ليه ريسبي بالخامات وكمياتها. تكلفة الكوب بتتحسب من أسعار الخامات الفعلية اللي اشتريت بيها، وهامش الربح بيظهر مع كل صنف — مش تقدير.</p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">أي تغيير في سعر خامة بينعكس على تكلفة كل منتج داخلها، فبتعرف تأثير الغلاء على ربحك قبل ما تحس بيه في الدرج.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الجرد والحركات والهالك</h2>
        <p className="text-sm leading-8 text-muted-foreground">جرد بشكل جدول، وحركات مسجلة لكل خامة، وهالك بيتسجل بسبب. الفرق بين المسجل والفعلي بيظهر قبل نهاية الشهر، مش بعدها.</p>
      </section>

      <ReviewsTeaser reviews={Route.useLoaderData()} />

      <Faq items={FAQS} />

      <RelatedLinks items={[
          { to: "/cashier", label: "الكاشير والطلبات" },
          { to: "/reports", label: "التقارير والربح الحقيقي" },
          { to: "/calculator", label: "حاسبة تكلفة الكوب" },
          { to: "/features/inventory", label: "تفاصيل المخزون" },
        ]} />
    </PageShell>
  );
}
