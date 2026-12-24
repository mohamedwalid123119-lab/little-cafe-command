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

const PATH = "/staff";
const TITLE = "إدارة موظفين الكافيه والورديات والصلاحيات | CAFE OS — نظام كافيهات مصر";
const DESCRIPTION = "كل موظف بحسابه ودوره وصلاحياته: كابتن، كاشير، باريستا، مدير. ورديات وقفل وردية يطابق الدرج مع المسجل، وتسجيل مين عمل إيه.";

const FAQS = [
  {
    q: "أقدر أمنع الكاشير من الخصومات؟",
    a: "أيوه، الصلاحيات بتتحدد لكل دور، والنظام بيرفض الإجراء من غير صلاحية مش بس بيخفيه.",
  },
  {
    q: "الموظف بيشوف تقارير الكافيه؟",
    a: "لأ، كل دور بيشوف الشاشات اللي تخصه. التقارير للمالك والمدير.",
  },
  {
    q: "أقدر أتابع أكتر من فرع؟",
    a: "أيوه، الفروع بتتسجل تحت نفس الكافيه، والموظف بيتحدد على فرع أو على كل الفروع.",
  },
];

export const Route = createFileRoute("/staff")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("الموظفين والشيفتات", PATH)) },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <PageShell eyebrow="الموظفين" title="الموظفين والورديات والصلاحيات في نظام كافيهك" intro="CAFE OS من Eagle Group — نظام تشغيل الكافيهات في مصر. الصلاحيات هنا مش إخفاء أزرار: النظام نفسه بيرفض الإجراء من غير صلاحية.">
      <section>
        <h2 className="mb-3 text-xl font-bold">دور لكل موظف</h2>
        <p className="text-sm leading-8 text-muted-foreground">الكابتن بيطلب، الكاشير بيحصّل، الباريستا بيجهّز، الصنايعي بيشوف تذاكر الشيشة، المدير والمالك بيشوفوا كل حاجة. كل موظف بيدخل بحسابه، والشاشات اللي مش من دوره مقفولة عليه.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الوردية من أولها لآخرها</h2>
        <p className="text-sm leading-8 text-muted-foreground">الوردية بتفتح برصيد بداية، وبتقفل بمعاينة: إجمالي المبيعات، كل طريقة دفع لوحدها، والمصروفات. الفرق بيظهر وقت القفل مش بعد يومين.</p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">كل عملية مسجلة باسم اللي عملها — مين فتح طاولة، مين حصّل، مين عدّل صنف بعد الدفع.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الفروع والصلاحيات</h2>
        <p className="text-sm leading-8 text-muted-foreground">الموظف بيتحدد على فرع معيّن أو على كل الفروع، والمالك بيختار. لو عندك أكتر من فرع، كل فرع بشغله وموظفينه، والاشتراك للكافيه.</p>
      </section>

      <ReviewsTeaser reviews={Route.useLoaderData()} />

      <Faq items={FAQS} />

      <RelatedLinks items={[
          { to: "/cashier", label: "الكاشير والطلبات" },
          { to: "/reports", label: "التقارير والربح الحقيقي" },
          { to: "/branches", label: "الفروع والاشتراكات" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
        ]} />
    </PageShell>
  );
}
