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

const PATH = "/reports";
const TITLE = "تقارير الكافيه والربح الحقيقي | CAFE OS — نظام كافيهات مصر";
const DESCRIPTION = "تقارير تشغيل الكافيه: مبيعات، تكلفة، هامش ربح، مخزون، مصروفات، وورديات — وتقرير قفل الوردية على تيليجرام بعد ربط شات المالك.";

const FAQS = [
  {
    q: "التقارير بتشمل تكلفة الخامات؟",
    a: "أيوه، الربح بيتحسب بعد تكلفة الخامات من الوصفات والمصروفات والهالك.",
  },
  {
    q: "أقدر أوصلني تقرير الوردية على التليفون؟",
    a: "أيوه، بعد ربط شات المالك على تيليجرام تقرير قفل الوردية بيوصلك عليه.",
  },
  {
    q: "التقارير على مستوى الفرع؟",
    a: "أيوه، ولو عندك أكتر من فرع كل فرع بتقاريره.",
  },
];

export const Route = createFileRoute("/reports")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("التقارير", PATH)) },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <PageShell eyebrow="التقارير" title="تقارير الكافيه والربح الحقيقي مش المبيعات بس" intro="CAFE OS من Eagle Group — نظام تشغيل الكافيهات في مصر. الكاشير بيقولك بعت بكام؛ التقارير بتقولك كسبت كام — والفرق بينهم هو تكلفة الخامات والهالك والمصروفات.">
      <section>
        <h2 className="mb-3 text-xl font-bold">أرقام التشغيل</h2>
        <p className="text-sm leading-8 text-muted-foreground">مبيعات اليوم والوردية، أفضل الأصناف، الأصناف اللي مش بتتحرك، متوسط الفاتورة، وتوزيع الدفع على الطرق المختلفة.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الربح الحقيقي</h2>
        <p className="text-sm leading-8 text-muted-foreground">الربح بيتحسب بعد تكلفة الخامات من الوصفات، والمصروفات، والهالك. يعني الرقم اللي بتشوفه هو اللي بيفضل في جيبك، مش إجمالي الكاشير.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تقرير قفل الوردية على تيليجرام</h2>
        <p className="text-sm leading-8 text-muted-foreground">بعد ربط شات المالك، تقرير قفل الوردية بيوصلك على تيليجرام: المبيعات، كل طريقة دفع، المصروفات، والفرق. من غير ما تفتح النظام.</p>
      </section>

      <ReviewsTeaser reviews={Route.useLoaderData()} />

      <Faq items={FAQS} />

      <RelatedLinks items={[
          { to: "/inventory", label: "المخزون والوصفات والتكلفة" },
          { to: "/staff", label: "الموظفين والشيفتات والصلاحيات" },
          { to: "/branches", label: "الفروع والاشتراكات" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
        ]} />
    </PageShell>
  );
}
