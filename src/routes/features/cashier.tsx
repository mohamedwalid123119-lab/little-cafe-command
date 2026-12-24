import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/features/cashier";
const TITLE =
  "نظام كاشير كافيه للطاولات والتيك أواي | CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "نظام كاشير كافيه بالعربي: فاتورة واحدة لكل طاولة، كابتن بياخد الطلبات وكاشير بيحصّل، تقسيم الدفع على أكتر من طريقة، طباعة فاتورة مؤقتة، وشغل مستمر لو النت قطع. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "ينفع أكتر من كابتن ياخدوا طلبات على نفس الطاولة؟",
    a: "أيوه، وأي إضافة بتروح على نفس فاتورة الطاولة. النظام بيسجل مين فتح الطاولة ومين أضاف كل صنف، والبارista بيطبع الجولة الجديدة بس بدل ما يعيد الفاتورة كلها.",
  },
  {
    q: "إزاي بيتحسب الدفع لو الجست دفع جزء كاش وجزء إنستاباي؟",
    a: "كل طريقة دفع ليها خانة مبلغ، والكاشير بيدخل المبلغ اللي اتحصّل بكل طريقة والمجموع لازم يساوي الفاتورة. قفل الوردية بعدها بيعرض كل طريقة لوحدها.",
  },
  {
    q: "الفاتورة المؤقتة بتطلع للجست قبل الدفع؟",
    a: "أيوه، الكاشير بيطبع فاتورة مؤقتة للجست قبل التحصيل، وبعد الدفع بتتحول لفاتورة محصّلة. الفاتورة بتحمل اسم الكافيه واللوجو والإنستجرام من إعدادات الكافيه.",
  },
  {
    q: "النظام بيدعم إلغاء صنف أو ترجيع بعد الدفع؟",
    a: "أيوه، في مرتجع وإلغاء لسطر في فاتورة مدفوعة مع تسجيل سبب التعديل، فالسجل بيفضل واضح ومحدش بيعدّل في رقم من غير أثر.",
  },
];

export const Route = createFileRoute("/features/cashier")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("كاشير الكافيه", PATH)) },
    ],
  }),
  component: CashierPage,
});

function CashierPage() {
  return (
    <PageShell
      eyebrow="نقطة البيع"
      title="نظام كاشير كافيه: الطاولات والتيك أواي في شاشة واحدة"
      intro="الكاشير في الكافيه مش زرار دفع وبس. الكابتن بياخد الطلب، البارista بيعمل المشروب، الكاشير بيحصّل ويقفل الوردية، والمالك عايز يعرف كل ده حصل إمتى وبإيد مين. صفحة دي بتشرح إزاي CAFE OS بيمشي اليوم من أول طاولة لحد قفل الوردية."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">طاولة واحدة، فاتورة واحدة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          كل طاولة بتفتح فاتورة واحدة، وكل إضافة الجست بيطلبها بتروح على نفس الفاتورة بدل ما تتفتح فواتير متفرقة. النظام بيمنع فتح طاولة بنفس الرقم قبل ما الفاتورة اللي عليها تتقفل، وده اللي بيمنع أشهر مشكلة في الكافيهات وقت الزحمة: طاولة ليها حسابين والجست بيدفع مرتين أو بينكر حاجة.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          أرقام الطاولات بتختار من أزرار جاهزة بدل الكتابة، وأي طاولة بتوضّح مين فتحها، فلو الكابتن مشي أو الوردية اتغيرت، اللي جاي بيكمّل من غير تخمين.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">كل دور بيشوف اللي يخصه بس</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          الكابتن بيطلب ويضيف أصناف وبس، من غير تحصيل ولا طباعة ولا قفل وردية. الكاشير بيحصّل ويقفل. البارista بيلاقي طلباته على شاشة منفصلة من غير ما يشوف حسابات، والطلب بيطبع على طابعة البارista أول ما يتبعت فمش محتاج يفتح الشاشة أصلًا. المالك والمدير بيشوفوا كل حاجة.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الدفع على أكتر من طريقة في نفس الفاتورة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          الجست بيدفع جزء كاش وجزء إنستاباي أو كارت أو محفظة أو تحويل بنكي، وكل طريقة ليها خانة مبلغ. مفيش طريقة محددة مسبقًا عشان الكاشير ميسجلش غلط، ومفيش طريقة «أخرى» عامة بتخلي التقارير بلا معنى. قفل الوردية بيطلع لكل طريقة رقمها لوحده، فبقالك مطابقة حقيقية بين اللي في الدرج واللي دخل الحساب.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الطباعة والفاتورة</h2>
        <ul className="list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>فاتورة مؤقتة للجست قبل التحصيل، وفاتورة محصّلة بعد الدفع.</li>
          <li>تيكت منفصل للبارista وواحد للصنايعي شيشة لو الكافيه بيقدم شيشة، وسطر واحد في الفاتورة للجست.</li>
          <li>الملاحظات اللي بتتكتب على الطلب بتطبع على تيكت البارista عشان المشروب يطلع صح.</li>
          <li>إعادة الطباعة متاحة، ومين طبع إيه مسجّل.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">وقت ما النت يقطع</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          البيع بيكمل على الجهاز بدون إنترنت، والعمليات بتتزامن أول ما الاتصال يرجع. لو حصل تعارض في كميات الخامات بسبب شغل أوفلاين، النظام بيعرض التعارض للمراجعة، وتقدر تراجع المخزون أو تعمل تسوية من نفس القائمة.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          جرب النظام بنفسك من{" "}
          <Link to="/auth" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة التسجيل
          </Link>
          ، أو شوف باقي الأقسام في{" "}
          <Link to="/features" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة المميزات
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/features/inventory", label: "المخزون والريسبي وتكلفة الكوب" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
          { to: "/features/qr-menu", label: "المنيو الرقمي وQR" },
          { to: "/cafe-management-cairo", label: "كافيهات القاهرة" },
          { to: "/cafe-management-6-october", label: "كافيهات ٦ أكتوبر" },
        ]}
      />
    </PageShell>
  );
}
