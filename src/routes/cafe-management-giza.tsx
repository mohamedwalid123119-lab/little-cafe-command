import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/cafe-management-giza";
const TITLE =
  "نظام إدارة كافيهات في الجيزة | CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "نظام إدارة كافيهات للجيزة — الدقي والمهندسين وفيصل والهرم والشيخ زايد: كاشير وطاولات، مخزون وتكلفة الكوب، ورديات وخزنة، ومنيو QR بالعربي. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "ينفع لكافيه صغير في فيصل أو الهرم؟",
    a: "أيوه. النظام مش محتاج أجهزة خاصة ولا فريق تقني: بيدخل من متصفح، والأقسام اللي مش محتاجها بتفضل مقفولة لحد ما تحتاجها.",
  },
  {
    q: "الكافيه بيقدم شيشة، النظام بيديرها؟",
    a: "أيوه. الشيشة قسم ثابت في المنيو، وأي صنف شيشة بيتبعت على شاشة وطابعة الصنايعي، وسطر واحد بيظهر في فاتورة الجست مع باقي الأصناف.",
  },
  {
    q: "النظام بيشتغل لو النت ضعيف؟",
    a: "البيع بيكمل بدون إنترنت، والعمليات بتتزامن أول ما الاتصال يرجع، مع قائمة تعارضات لو الكميات اختلفت.",
  },
];

export const Route = createFileRoute("/cafe-management-giza")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("كافيهات الجيزة", PATH)) },
    ],
  }),
  component: GizaPage,
});

function GizaPage() {
  return (
    <PageShell
      eyebrow="الجيزة"
      title="نظام إدارة كافيهات في الجيزة"
      intro="الجيزة مش سوق واحد: الدقي والمهندسين فيهم إيجار عالي وجمهور شغّال، وفيصل والهرم فيهم كافيهات عائلية وطلبات مسائية، والشيخ زايد فيها كمبوندات وكافيهات جديدة. النظام اللي ينفع هنا لازم يكون مرن في التشغيل، مش قالب واحد للكل."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">الدقي والمهندسين: سرعة وصنف مظبوط</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          في مناطق زي الدقي والمهندسين، الجمهور بيدخل في وقت قصير ومحتاج خدمة سريعة. النظام بيدي الكابتن شاشة طلبات بسيطة بدون تحصيل، والكاشير شاشة تحصيل بتقسيم دفع، والبارista تيكت مطبوع بيروح له على طول. النتيجة إن الطلب بيخرج من غير مشاوير زيادة.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الشيشة والمشروبات على نفس الفاتورة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          كتير من كافيهات الجيزة بتقدم شيشة مع القهوة. في CAFE OS الشيشة تصنيف ثابت، وأي صنف شيشة بيتبعت على شاشة الصنايعي وطابعته، والجست بيشوف فاتورة واحدة فيها المشروبات والشيشة. الحساب بيبقى واضح والتحصيل مرة واحدة.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الطلبات المسائية والعمالة المتغيرة</h2>
        <ul className="list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>وردية واحدة بتقفل بكل عملياتها، فمش هتلاقي طاولة من إمبارح معلقة.</li>
          <li>كل موظف بحسابه: لو حد ساب الشغل، الحساب بيتقفل والصلاحيات بتروح معاه.</li>
          <li>الخزنة بتفصل الكاش اللي في الدرج عن التحصيل بره الدرج، وده بيسهّل مطابقة آخر الليل.</li>
          <li>تقرير قفل الوردية بيوصل على تيليجرام لما الكافيه يربط شات صاحبه، تقرأه من غير ما ترجع للكافيه.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تبدأ إزاي</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          دخّل خاماتك الأساسية وأسعارها، اكتب ريسبي أهم المشروبات، وحدد صلاحيات الموظفين. أول وردية بتشغّلها بتبقى تجربة حقيقية بأرقامك، وبعدها التكلفة والهامش بيبقوا أرقام تقدر تخطط عليها.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          شوف كمان{" "}
          <Link to="/cafe-management-6-october" className="font-medium underline underline-offset-4 hover:text-primary">
            كافيهات ٦ أكتوبر
          </Link>{" "}
          و{" "}
          <Link to="/features/qr-menu" className="font-medium underline underline-offset-4 hover:text-primary">
            المنيو وQR
          </Link>{" "}
          أو ابدأ من{" "}
          <Link to="/auth" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة التسجيل
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/cafe-management-cairo", label: "نظام إدارة كافيهات في القاهرة" },
          { to: "/cafe-management-6-october", label: "نظام إدارة كافيهات في ٦ أكتوبر" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
          { to: "/blog/best-cafe-management-software-egypt", label: "دليل اختيار النظام" },
        ]}
      />
    </PageShell>
  );
}
