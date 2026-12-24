import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/cafe-management-cairo";
const TITLE =
  "نظام إدارة كافيهات في القاهرة | CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "نظام إدارة كافيهات للقاهرة: كاشير سريع وقت الذروة، فاتورة واحدة لكل طاولة، مخزون وتكلفة، ورديات وخزنة، ومنيو QR — بالعربي وبيشتغل من الموبايل والتابلت. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "النظام مناسب لكافيه في مول أو وسط البلد؟",
    a: "أيوه. الشغل في المناطق الزحمة بيحتاج سرعة في الطلبات ودقة في التحصيل، والنظام مبني على فاتورة واحدة لكل طاولة وتقسيم الدفع، وده بيقلل الأخطاء وقت الذروة.",
  },
  {
    q: "لو عندي أكتر من فرع في القاهرة؟",
    a: "كل فرع بيسجل ككافيه بحسابه ومخزونه ووردياته، والمالك بيدخل على الفروع من حساب واحد ويشوف تقارير كل فرع.",
  },
  {
    q: "بيشتغل على أجهزة الكاشير الموجودة؟",
    a: "النظام ويب، بيشتغل من متصفح على جهاز الكاشير أو تابلت أو موبايل، والطباعة بتطلع على الطابعة الموصولة بالجهاز.",
  },
];

export const Route = createFileRoute("/cafe-management-cairo")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("كافيهات القاهرة", PATH)) },
    ],
  }),
  component: CairoPage,
});

function CairoPage() {
  return (
    <PageShell
      eyebrow="القاهرة"
      title="نظام إدارة كافيهات في القاهرة"
      intro="كافيهات القاهرة بتشتغل على إيقاع مختلف: ذروة بعد العصر ومساء الخميس والجمعة، إيجارات عالية، عمالة بتتغير، ومنافسة على نفس الشارع. في الإيقاع ده، الفرق بين نظام ونظام هو اللي بيحدد إذا كان المالك عارف أرقامه ولا بيكتشفها في آخر الشهر."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">الذروة هي الاختبار الحقيقي</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          لما الكافيه يمتلي، الوقت اللي بيتضيع في طلب واحد أو في تدوير فاتورة بيبقى فلوس. CAFE OS بيمشي على فاتورة واحدة لكل طاولة، والكابتن بيضيف على نفس الفاتورة، والبارista بيستلم الجولة الجديدة بس. تقسيم الدفع على كاش وإنستاباي وكارت في نفس الفاتورة بيخلي التحصيل أسرع وأقل جدلًا.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إيجار عالي يعني كل جنيه محسوب</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          في منطقة إيجارها عالي، الهامش بيتحدد بالتفاصيل: كام جرام بن في الكوب، كام مل لبن، والهالك اليومي. النظام بيحسب تكلفة كل صنف من ريسبيه وأسعار الخامات الفعلية، ويطلع هامش الربح لكل منتج، فتقدر تعرف الصنف اللي مبيعاته عالية وربحه ضعيف قبل ما تعمله عرض.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">موظفين بيتغيروا، والحساب لازم يفضل مضبوط</h2>
        <ul className="list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>كل موظف بحسابه وصلاحياته: كابتن، كاشير، بارista، أمين مخزن، مدير.</li>
          <li>كل فاتورة مسجل مين فتحها ومين أضاف ومين حصّل.</li>
          <li>قفل الوردية بيفصل كاش الدرج عن الكاش اللي بره، فالمطابقة بتفضل مفهومة مهما تغير الكاشير.</li>
          <li>تقرير قفل الوردية والجرد بيوصل على تيليجرام للمالك لما الكافيه يربط شات صاحبه.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">أكتر من فرع في القاهرة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          لو عندك فرعين أو تلاتة، كل فرع بيشتغل بحسابه ومخزونه ووردياته، والمالك بيدخل من حساب واحد ويقارن. الفروع مش بتشارك مخزون بينها، لأن ده اللي بيحصل فعلًا: كل فرع بيستلم ويصرف لوحده، واللي بيتنقل بينهم بيتسجل كحركة مش كتحويل مخزون وهمي.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          ابدأ من{" "}
          <Link to="/auth" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة التسجيل
          </Link>{" "}
          أو شوف{" "}
          <Link to="/features/cashier" className="font-medium underline underline-offset-4 hover:text-primary">
            كاشير الكافيه
          </Link>{" "}
          و{" "}
          <Link to="/features/inventory" className="font-medium underline underline-offset-4 hover:text-primary">
            المخزون والتكلفة
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/cafe-management-giza", label: "نظام إدارة كافيهات في الجيزة" },
          { to: "/cafe-management-6-october", label: "نظام إدارة كافيهات في ٦ أكتوبر" },
          { to: "/features", label: "كل مميزات CAFE OS" },
          { to: "/blog/best-cafe-management-software-egypt", label: "دليل اختيار النظام" },
        ]}
      />
    </PageShell>
  );
}
