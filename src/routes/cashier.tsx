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

const PATH = "/cashier";
const TITLE = "نظام كاشير كافيه | الطاولات والطلبات والدفع | CAFE OS — نظام كافيهات مصر";
const DESCRIPTION = "كاشير كافيه بالعربي: فاتورة واحدة لكل طاولة، كابتن بياخد الطلب وكاشير بيحصّل، تقسيم الدفع على أكتر من طريقة، طباعة للباريستا، وشغل مستمر لو النت قطع.";

const FAQS = [
  {
    q: "ينفع أكتر من كابتن ياخدوا طلبات على نفس الطاولة؟",
    a: "أيوه، وأي إضافة بتروح على نفس الفاتورة، والنظام بيسجل مين فتح الطاولة ومين أضاف كل صنف.",
  },
  {
    q: "النظام بيشتغل لو النت قطع؟",
    a: "أيوه، البيع بيكمل على الجهاز بدون إنترنت، والعمليات بتتزامن أول ما الاتصال يرجع.",
  },
  {
    q: "إزاي أعرف مبيعات كل طريقة دفع؟",
    a: "قفل الوردية بيعرض كل طريقة دفع لوحدها، والتقارير بتجمعها على مستوى اليوم والوردية.",
  },
];

export const Route = createFileRoute("/cashier")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("الكاشير والطلبات", PATH)) },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <PageShell eyebrow="الكاشير" title="نظام كاشير كافيه في مصر: الطاولات والطلبات والدفع" intro="CAFE OS من Eagle Group — نظام تشغيل الكافيهات في مصر. الكاشير هنا مش زرار دفع وبس: الطاولة والطلب والتحصيل وقفل الوردية كلهم في مسار واحد، وكل دور بيشوف اللي يخصه.">
      <section>
        <h2 className="mb-3 text-xl font-bold">طاولة واحدة، فاتورة واحدة</h2>
        <p className="text-sm leading-8 text-muted-foreground">كل طاولة بتفتح فاتورة واحدة، وأي إضافة بتروح على نفس الفاتورة بدل ما تتفتح فواتير متفرقة. النظام بيمنع فتح طاولة بنفس الرقم قبل ما فاتورتها تتقفل، وده اللي بيمنع أشهر مشكلة وقت الزحمة: طاولة ليها حسابين.</p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">أرقام الطاولات بتختار من أزرار جاهزة، وكل طاولة بتوضّح مين فتحها، فلو الوردية اتغيرت اللي جاي بيكمّل من غير تخمين.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">كل دور بيشوف اللي يخصه</h2>
        <p className="text-sm leading-8 text-muted-foreground">الكابتن بيطلب ويضيف أصناف من غير تحصيل ولا طباعة ولا قفل وردية. الكاشير بيحصّل ويقفل. الباريستا بيلاقي طلباته على شاشة منفصلة، والطلب بيطبع على طابقته أول ما يتبعت. المالك والمدير بيشوفوا كل حاجة.</p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الدفع على أكتر من طريقة في نفس الفاتورة</h2>
        <p className="text-sm leading-8 text-muted-foreground">كاش وإنستاباي وكارت ومحفظة وتحويل بنكي — كل طريقة ليها خانة مبلغ في نفس الفاتورة. قفل الوردية بيطلع لكل طريقة رقمها لوحده، فبقالك مطابقة حقيقية بين الدرج والحساب.</p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">ولو النت قطع، البيع بيكمل على الجهاز والعمليات بتتزامن أول ما الاتصال يرجع.</p>
      </section>

      <ReviewsTeaser reviews={Route.useLoaderData()} />

      <Faq items={FAQS} />

      <RelatedLinks items={[
          { to: "/inventory", label: "المخزون والوصفات والتكلفة" },
          { to: "/staff", label: "الموظفين والشيفتات والصلاحيات" },
          { to: "/reports", label: "التقارير والربح الحقيقي" },
          { to: "/features/cashier", label: "تفاصيل الكاشير" },
        ]} />
    </PageShell>
  );
}
