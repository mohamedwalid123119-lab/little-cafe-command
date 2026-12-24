import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/cafe-management-6-october";
const TITLE =
  "نظام إدارة كافيهات في ٦ أكتوبر | CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "نظام إدارة كافيهات في ٦ أكتوبر: تجهيز الكافيه من أول يوم بالخامات والريسبي والصلاحيات، كاشير وطاولات، منيو QR، ورديات وخزنة، وتقارير أرباح بالعربي. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "الكافيه لسه بيفتح، أبدأ بالنظام إمتى؟",
    a: "قبل الافتتاح. إدخال الخامات والريسبي والصلاحيات بياخد وقت، ولو دخلت بيهم من أول يوم بيبقى عندك تكلفة حقيقية من أول وردية بدل ما تبدأ بالورق وتصلّح بعد شهر.",
  },
  {
    q: "الكافيه في كمبوند والإنترنت بيتقطع؟",
    a: "البيع بيكمل بدون إنترنت على الجهاز، والعمليات بتتزامن لما الاتصال يرجع، مع قائمة تعارضات لو في كميات اختلفت.",
  },
  {
    q: "في تدريب للموظفين؟",
    a: "الشاشات مقسومة حسب الدور: الكابتن بيشوف الطلبات، الكاشير التحصيل، البارista طلباته. الموظف بيتعلم الشاشة اللي تخصه بس، وده بيقلل وقت التدريب.",
  },
];

export const Route = createFileRoute("/cafe-management-6-october")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("كافيهات ٦ أكتوبر", PATH)) },
    ],
  }),
  component: OctoberPage,
});

function OctoberPage() {
  return (
    <PageShell
      eyebrow="٦ أكتوبر"
      title="نظام إدارة كافيهات في ٦ أكتوبر"
      intro="٦ أكتوبر فيها كافيهات جديدة بتفتح كل شهور، وجمهور عائلي وطلبة جامعات، وكمبوندات بعيدة عن مركز البلد. الكافيه الجديد هنا بيبدأ من الصفر، والقرار الأول اللي بيأثر على كل حاجة بعدين هو: هتفتح بأنظمة إيه؟"
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">ابدأ بأرقام حقيقية من أول وردية</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          أغلب الكافيهات الجديدة بتفتح بالورق أو ببرنامج كاشير بيحسب المبيعات وبس. بعد شهرين بيسألوا: إحنا بنكسب كام؟ ومحدش عارف، لأن تكلفة الكوب ما اتحددتش. لو دخلت الخامات وأسعارها والريسبي من الأول، أول تقرير أرباح بيبقى حقيقي، والقرارات بعد كده مبنية على رقم مش إحساس.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تجهيز الكافيه قبل الافتتاح</h2>
        <ul className="list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>خامات بالوحدات اللي بتشتري بيها، وأسعارها من فواتير الموردين.</li>
          <li>ريسبي لأهم المشروبات، وتكلفة كل صنف وهامشه.</li>
          <li>حساب لكل موظف بصلاحياته: كابتن، كاشير، بارista، مخزن، مدير.</li>
          <li>منيو الكافيه بلينك وQR جاهز على الترابيزة من أول يوم.</li>
          <li>ربط شات تيليجرام للمالك عشان تقارير الوردية والجرد توصل عليه.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">جمهور عائلي وطلبات متزامنة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          في الكافيهات العائلية الطلب بيبقى كبير ومتنوع، والفاتورة الواحدة فيها مشروبات وحلويات وشيشة أحيانًا. فاتورة واحدة لكل طاولة وتقسيم الدفع على أكتر من طريقة بيخلي التحصيل مرة واحدة والفاتورة مفهومة للجست، وتيكتات البارista والصنايعي بتطلع منفصلة عشان كل واحد يعمل شغله.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">بعيد عن مركز البلد: الطباعة والتقارير</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          الكافيه في كمبوند أو على طريق بعيد معناه إن المالك مش دايمًا موجود. تقارير الوردية والجرد على تيليجرام بعد ربط شات المالك، وقفل الوردية المطبوع، ولوحة التقارير في النظام، كلها بتخلي المتابعة عن بعد ممكنة بدون مكالمات كل ساعة.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          ابدأ من{" "}
          <Link to="/auth" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة التسجيل
          </Link>{" "}
          أو اقرأ{" "}
          <Link to="/features" className="font-medium underline underline-offset-4 hover:text-primary">
            مميزات النظام
          </Link>{" "}
          و{" "}
          <Link to="/blog/best-cafe-management-software-egypt" className="font-medium underline underline-offset-4 hover:text-primary">
            دليل اختيار نظام إدارة الكافيهات
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/cafe-management-cairo", label: "نظام إدارة كافيهات في القاهرة" },
          { to: "/cafe-management-giza", label: "نظام إدارة كافيهات في الجيزة" },
          { to: "/features/inventory", label: "المخزون والريسبي وتكلفة الكوب" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
        ]}
      />
    </PageShell>
  );
}
