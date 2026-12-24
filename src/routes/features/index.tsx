import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/features";
const TITLE =
  "مميزات نظام إدارة الكافيهات CAFE OS — كل أقسام الكافيه في نظام واحد | نظام كافيهات مصر";
const DESCRIPTION =
  "مميزات CAFE OS بالتفصيل: كاشير الكافيه والطاولات، المخزون والريسبي وتكلفة الكوب، المنيو وQR، الورديات والتقارير، صلاحيات الموظفين، والعمل بدون إنترنت. · نظام كافيهات مصر";

const MODULES = [
  {
    to: "/features/cashier",
    title: "كاشير الكافيه والطاولات",
    body:
      "شاشة تشغيل للكاشير والكابتن: طاولات وتيك أواي، فاتورة واحدة لكل طاولة، تقسيم الدفع على أكتر من طريقة، وطباعة فاتورة مؤقتة للجست قبل التحصيل.",
  },
  {
    to: "/features/inventory",
    title: "المخزون والريسبي وتكلفة الكوب",
    body:
      "خامات بالجرام والكيلو، فواتير مشتريات تدخل المخزن والمصروفات مع بعض، جرد بشكل جدول، وريسبي لكل منتج يحسب تكلفته من أسعار الخامات الفعلية.",
  },
  {
    to: "/features/qr-menu",
    title: "المنيو الرقمي وQR",
    body:
      "منيو الكافيه أونلاين بلينك وQR، الجست يشوف الأسعار والمنتجات الخالصة، والطلب يوصل للكاشير والبارista برقم الترابيزة من غير تطبيق ينزل.",
  },
  {
    to: "/features/shifts-reports",
    title: "الورديات والتقارير",
    body:
      "فتح وقفل وردية، خزنة وفرق الكاش داخل وخارج الدرج، تقرير قفل الوردية على تيليجرام بعد ربط شات المالك، وتقارير أرباح وتشغيل تعرف منها إيه اللي بيكسب فعلًا.",
  },
];

const FAQS = [
  {
    q: "CAFE OS كاشير بس ولا نظام إدارة كامل؟",
    a: "نظام إدارة كافيهات كامل: نقطة بيع، مخزون وخامات، ريسبي وتكلفة، موردين ومشتريات، ورديات وخزنة، موظفين وصلاحيات، منيو QR، وتقارير. الكاشير جزء منه، مش كل حاجة.",
  },
  {
    q: "النظام بيشتغل من الموبايل والتابلت؟",
    a: "أيوه، النظام ويب وبيشتغل من متصفح على موبايل أو تابلت أو لابتوب. الكاشير والبارista والكابتن كل واحد بيدخل من جهازه بالصلاحية اللي تخصه.",
  },
  {
    q: "لو النت قطع في الكافيه؟",
    a: "البيع بيكمل بدون إنترنت، وأول ما الاتصال يرجع النظام يزامن العمليات. لو حصل تعارض في الكميات، النظام يعرضه في قائمة توازن عشان تراجع أو تعدّل المخزون.",
  },
  {
    q: "هل في صلاحيات مختلفة لكل موظف؟",
    a: "أيوه. الكابتن يطلب ويضيف وبس، الكاشير يحصّل ويقفل الوردية، البارista يشوف طلباته، والمالك والمدير يشوفوا التقارير. كل فاتورة مسجّل مين فتحها.",
  },
];

export const Route = createFileRoute("/features/")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("المميزات", PATH)) },
    ],
  }),
  component: FeaturesPage,
});

function FeaturesPage() {
  return (
    <PageShell
      eyebrow="المميزات"
      title="مميزات نظام إدارة الكافيهات CAFE OS"
      intro="الكافيه مش كاشير وبس: خامات بتتلف، كوب تكلفته مش معروفة، موظف بياخد طلبات وموظف بيحصّل، ووردية بتتقفل من غير ما تعرف الدرج فيه كام. CAFE OS بيجمع الأجزاء دي في نظام واحد بالعربي، وكل قسم فيه ليه صفحة تفصيلية هنا."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">الأقسام الأساسية</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {MODULES.map((module) => (
            <div key={module.to} className="rounded-2xl border bg-card/50 p-5">
              <h3 className="mb-2 text-base font-semibold">
                <Link to={module.to} className="font-medium underline underline-offset-4 hover:text-primary">
                  {module.title}
                </Link>
              </h3>
              <p className="text-sm leading-7 text-muted-foreground">{module.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">حاجات بتفرق في التشغيل اليومي</h2>
        <ul className="list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>فاتورة واحدة لكل طاولة: الطاولة مقفولة على فاتورتها، وأي إضافة بتروح على نفس الفاتورة، والبارista بيطبع الجولة الجديدة بس.</li>
          <li>تقسيم الدفع: كاش وكارت ومحفظة وإنستاباي وتحويل بنكي على نفس الفاتورة، وكل طريقة بمبلغها.</li>
          <li>قفل الوردية بيفصل الكاش اللي دخل الدرج عن اللي اتحصّل بره الدرج، والمصروف النقدي بيقلّل المتوقع في الدرج.</li>
          <li>فاتورة الشراء بتتحول لمصروف وخامات في المخزن مرة واحدة، وأي تعديل على فاتورة شراء بيظهر إنها اتعدّلت.</li>
          <li>المخزون بيتحرك كسجل حركات: كل استلام وكل صرف وكل تسوية ليهم سطر، والرصيد بيتحسب من الحركات مش من رقم مكتوب بالإيد.</li>
          <li>خدمة وضريبة اختيارية بتتحسب على فاتورة الجست بس، ومش بتلمس فواتير المشتريات.</li>
          <li>شاشة منفصلة للبارista وشاشة للصنايعي شيشة لو الكافيه بيقدم شيشة، وكل واحدة بتشوف طلباتها هي.</li>
          <li>حساب لكل موظف برقم موبايله وكلمة مرور، والصلاحيات بتتحدد من عند المالك.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إزاي تبدا على النظام</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          بتعمل حساب الكافيه، بتدخل الخامات وأسعارها، بتحدد ريسبي كل منتج على المنيو، وبتضيف الموظفين بصلاحياتهم. بعد كده بتفتح وردية وتشغّل يوم كامل: طلبات، تحصيل، قفل وردية، وتقرير. أول أسبوع غالبًا بيتظبط فيه الريسبي وأسعار الخامات، وبعدها التكلفة والأرباح بيبقوا أرقام حقيقية مش تقديرات.
        </p>
        <p className="mt-4 text-sm leading-8 text-muted-foreground">
          لو حابب تشوف النظام شغال قبل ما تبدأ، ابدأ من{" "}
          <Link to="/auth" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة التسجيل
          </Link>{" "}
          أو اقرأ{" "}
          <Link to="/blog/best-cafe-management-software-egypt" className="font-medium underline underline-offset-4 hover:text-primary">
            دليل اختيار نظام إدارة الكافيهات
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/features/cashier", label: "نظام كاشير الكافيه والطاولات" },
          { to: "/features/inventory", label: "المخزون والريسبي وتكلفة الكوب" },
          { to: "/features/qr-menu", label: "المنيو الرقمي وQR" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
          { to: "/cafe-management-cairo", label: "نظام إدارة كافيهات في القاهرة" },
        ]}
      />
    </PageShell>
  );
}
