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

const PATH = "/branches";
const TITLE = "الفروع والاشتراكات في نظام كافيهات | CAFE OS — نظام كافيهات مصر";
const DESCRIPTION = "أكتر من فرع تحت كافيه واحد: كل فرع بشغله وموظفينه، والموظف بيتحدد على فرع أو على كل الفروع، والاشتراك للكافيه مش لكل مستخدم.";

const FAQS = [
  {
    q: "الاشتراك بيتحسب لكل موظف؟",
    a: "لأ، الاشتراك للكافيه، والموظفين بيدخلوا بحساباتهم في نفس الاشتراك.",
  },
  {
    q: "أقدر أفتح فرع تاني على نفس الحساب؟",
    a: "أيوه، الفروع بتتسجل تحت نفس الكافيه، وكل فرع بشغله وتقاريره.",
  },
  {
    q: "الأسعار بتختلف لو عندي فروع؟",
    a: "الباقات معلنة على صفحة الأسعار: شهري وسنوي ومدد متوسطة، وكل باقة فيها كل المميزات.",
  },
];

export const Route = createFileRoute("/branches")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("الفروع والاشتراكات", PATH)) },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <PageShell eyebrow="الفروع" title="الفروع والاشتراكات: كافيه واحد أو أكتر بنفس النظام" intro="CAFE OS من Eagle Group — نظام تشغيل الكافيهات في مصر. لو عندك فرع واحد أو أكتر، الشغل منظم تحت كافيه واحد، والاشتراك للكافيه مش لكل مستخدم.">
      <section>
        <h2 className="mb-3 text-xl font-bold">فرع رئيسي وفروع إضافية</h2>
        <p className="text-sm leading-8 text-muted-foreground">الكافيه بيتسجل بفرعه الرئيسي، وكل فرع إضافي بيتسجل تحت نفس الكافيه. كل فرع بشغله وموظفينه ومخزونه وتقاريره.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الموظف على فرع أو على الكل</h2>
        <p className="text-sm leading-8 text-muted-foreground">الموظف بيتحدد على فرع معيّن، أو على كل الفروع لو شغله إشرافي. الصلاحيات بتتحدد من الدور، والفروع من التحديد.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الاشتراك للكافيه</h2>
        <p className="text-sm leading-8 text-muted-foreground">الاشتراك على الكافيه مش على كل مستخدم، وكل الباقات فيها نفس المميزات — الفرق في المدة بس. تقدر تبدأ بتجربة على كافيهك قبل أي دفع.</p>
      </section>

      <ReviewsTeaser reviews={Route.useLoaderData()} />

      <Faq items={FAQS} />

      <RelatedLinks items={[
          { to: "/staff", label: "الموظفين والشيفتات والصلاحيات" },
          { to: "/reports", label: "التقارير والربح الحقيقي" },
          { to: "/pricing", label: "الأسعار" },
          { to: "/cashier", label: "الكاشير والطلبات" },
        ]} />
    </PageShell>
  );
}
