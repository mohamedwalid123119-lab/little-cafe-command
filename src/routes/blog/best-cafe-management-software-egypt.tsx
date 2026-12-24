import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/blog/best-cafe-management-software-egypt";
const TITLE =
  "أفضل برامج إدارة الكافيهات في مصر 2026: إزاي تختار؟ | نظام كافيهات مصر";
const DESCRIPTION =
  "دليل عملي لاختيار نظام إدارة كافيه في مصر: معايير المقارنة في جدول، أنواع الأنظمة الموجودة، أسئلة تسألها قبل الشراء، وأخطاء بتكلفك فلوس — بدون أسعار. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "إيه الفرق بين برنامج كاشير ونظام إدارة كافيه؟",
    a: "برنامج الكاشير بيسجل مبيعات ويطبع فواتير. نظام الإدارة بيضيف المخزون والريسبي وتكلفة الصنف والورديات والخزنة وصلاحيات الموظفين والتقارير. الكاشير جزء من النظام، لكنه مش النظام كله.",
  },
  {
    q: "لازم أدفع أكتر عشان أخذ نظام كامل؟",
    a: "مش شرط، والأهم إنك تقارن نفس الحاجة. نظام رخيص بيحسب مبيعات بس هيسيبك تحسب التكلفة بإيدك، وده شغل ووقت وغلط. قارن على أساس المميزات اللي هتستخدمها فعلًا في كافيهك.",
  },
  {
    q: "أجرب النظام قبل ما أشتري إزاي؟",
    a: "اطلب تجربة على بيانات كافيهك مش على بيانات عرض. دخّل ١٠ خامات و٣ مشروبات، وشغّل وردية كاملة: طلبات، تحصيل، قفل وردية، وجرد. لو النظام عدّى اليوم ده بسهولة، هو مناسب.",
  },
  {
    q: "إيه أهم حاجة أتأكد منها؟",
    a: "إن التكلفة بتتحسب من الريسبي وأسعار الخامات الفعلية، وإن الوردية بتقفل بتفصيل طرق الدفع. لو النظام مش قادر يعمل الاتنين، مش هتعرف ربحك الحقيقي.",
  },
];

const ARTICLE_STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "Article",
  headline: TITLE,
  description: DESCRIPTION,
  inLanguage: "ar",
  datePublished: "2026-12-23",
  dateModified: "2026-12-23",
  mainEntityOfPage: `${SITE_ORIGIN}${PATH}`,
  author: { "@type": "Organization", name: "CAFE OS" },
  publisher: {
    "@type": "Organization",
    name: "CAFE OS",
    logo: { "@type": "ImageObject", url: `${SITE_ORIGIN}/icons/cafe-os.svg` },
  },
};

export const Route = createFileRoute("/blog/best-cafe-management-software-egypt")({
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
      { type: "application/ld+json", children: JSON.stringify(ARTICLE_STRUCTURED_DATA) },
      { type: "application/ld+json", children: JSON.stringify(faqStructuredData(FAQS)) },
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("دليل اختيار النظام", PATH)) },
    ],
  }),
  component: ArticlePage,
});

function ArticlePage() {
  return (
    <PageShell
      eyebrow="دليل"
      title="أفضل برامج إدارة الكافيهات في مصر 2026: إزاي تختار؟"
      intro="السؤال مش «إيه أشهر برنامج؟» السؤال «إيه اللي كافيهي محتاجه فعلًا، وإيه اللي هيفضل شغال بعد ست شهور؟» الدليل ده مش قائمة أسعار ولا ترتيب مدفوع: ده معايير تقارن بيها أي نظام، بأنواع الأنظمة الموجودة، وأسئلة تسألها للبائع قبل ما تقرر."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">أنواع الأنظمة اللي هتلاقيها في السوق</h2>
        <div className="space-y-3 text-sm leading-8 text-muted-foreground">
          <p>
            <strong className="text-foreground">برامج كاشير ونقاط بيع:</strong> بتركز على تسجيل المبيعات وطباعة الفواتير. سريعة وبسيطة، لكنها غالبًا بتسيب المخزون والتكلفة بره الحساب.
          </p>
          <p>
            <strong className="text-foreground">أنظمة مطاعم بتوصيل:</strong> بتربط الطلبات من تطبيقات التوصيل وتدير المطبخ. مفيدة لو معظم شغلك توصيل، وزيادة تعقيد لو كافيه بيعتمد على الترابيزة.
          </p>
          <p>
            <strong className="text-foreground">أنظمة ERP أجنبية:</strong> قوية جدًا في المحاسبة، لكنها بتتظبط بمحاسب ومش بالعربي اللي الكابتن والكاشير بيفهموه، وسعرها غالبًا بيفصلها عن كافيه صغير.
          </p>
          <p>
            <strong className="text-foreground">أنظمة إدارة كافيهات متخصصة:</strong> بتجمع الكاشير والمخزون والريسبي والورديات والتقارير في نظام واحد بالعربي. دي الفئة اللي معظم الكافيهات المصرية بتحتاجها فعلًا.
          </p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">جدول المعايير</h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead>
              <tr className="bg-muted/40">
                <th className="border p-2 font-semibold">المعيار</th>
                <th className="border p-2 font-semibold">ليه مهم</th>
                <th className="border p-2 font-semibold">إزاي تتأكد منه</th>
              </tr>
            </thead>
            <tbody className="text-muted-foreground">
              <tr>
                <td className="border p-2">تكلفة الصنف من الريسبي</td>
                <td className="border p-2">من غيرها الربح تقدير</td>
                <td className="border p-2">جرّب تكتب ريسبي مشروب وشوف التكلفة بتتحدث مع سعر الخامة</td>
              </tr>
              <tr>
                <td className="border p-2">فاتورة واحدة لكل طاولة</td>
                <td className="border p-2">بتمنع حسابين لنفس الجست</td>
                <td className="border p-2">افتح طاولة وأضف مرتين واتأكد إنها فاتورة واحدة</td>
              </tr>
              <tr>
                <td className="border p-2">تقسيم الدفع</td>
                <td className="border p-2">الجست بيدفع كاش وإنستاباي مع بعض</td>
                <td className="border p-2">حصّل فاتورة بطريقتين وشوف قفل الوردية بيفصلهم</td>
              </tr>
              <tr>
                <td className="border p-2">الوردية والخزنة</td>
                <td className="border p-2">الفرق اليومي في الدرج</td>
                <td className="border p-2">اقفل وردية وشوف الفرق والمصروف النقدي ظاهرين</td>
              </tr>
              <tr>
                <td className="border p-2">صلاحيات لكل دور</td>
                <td className="border p-2">الكابتن مش لازم يحصّل</td>
                <td className="border p-2">اعمل حساب كابتن وشوف الشاشة بتقفل إيه</td>
              </tr>
              <tr>
                <td className="border p-2">العمل بدون إنترنت</td>
                <td className="border p-2">النت بيقطع وقت الزحمة</td>
                <td className="border p-2">افصل النت وبيع صنفين وشوف التزامن بعد الرجوع</td>
              </tr>
              <tr>
                <td className="border p-2">اللغة والدعم</td>
                <td className="border p-2">الموظف بيتعلم اللي بيفهمه</td>
                <td className="border p-2">اتكلم مع الدعم بالعربي واسأل عن وقت الاستجابة</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">أسئلة اسألها قبل ما تدفع</h2>
        <ul className="list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>الريسبي بيتكتب مرة واحدة لكل منتج، ولا كل مرة بتدخل الكميات؟</li>
          <li>فاتورة الشراء بتدخل المخزن والمصروفات مع بعض، ولا لازم أسجلها مرتين؟</li>
          <li>الفاتورة المؤقتة للجست بتطلع قبل التحصيل؟</li>
          <li>لو الكاشير قفل الوردية بالغلط، إيه اللي بيحصل؟</li>
          <li>أقدر أصدّر بياناتي لو حبيت أسيب النظام؟</li>
          <li>التجربة على بيانات كافيهي ولا على كافيه عرض جاهز؟</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">أخطاء شائعة بتكلف فلوس</h2>
        <div className="space-y-3 text-sm leading-8 text-muted-foreground">
          <p>
            <strong className="text-foreground">الشراء على أساس السعر لوحده:</strong> نظام رخيص مش بيحسب التكلفة بيخليك تدفع الفرق في وقتك وفي قرارات غلط.
          </p>
          <p>
            <strong className="text-foreground">تأجيل الريسبي:</strong> كافيه بقاله سنة بيشتغل من غير ريسبي معناه سنة قرارات على أرقام تقديرية.
          </p>
          <p>
            <strong className="text-foreground">تجاهل الصلاحيات:</strong> كل موظف بيشوف كل حاجة معناه إن مفيش مسؤولية واضحة على فرق الدرج.
          </p>
          <p>
            <strong className="text-foreground">التجربة على بيانات عرض:</strong> البيانات الجاهزة بتخفي المشاكل. جرّب على خاماتك وأسعارك أنت.
          </p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">خطة تجربة أسبوع</h2>
        <ol className="list-decimal space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>يوم ١: دخّل ١٠ خامات بأسعارها من آخر فواتير شراء.</li>
          <li>يوم ٢: اكتب ريسبي ٥ مشروبات وقارن التكلفة بسعر البيع.</li>
          <li>يوم ٣: اعمل حسابات الموظفين بصلاحياتهم وشغّل وردية تجريبية.</li>
          <li>يوم ٤–٥: شغّل الشفت الحقيقي على النظام، مع فاتورة مؤقتة وتحصيل مقسوم.</li>
          <li>يوم ٦: اقفل الوردية وقارن الدرج، واعمل جرد سريع لخامتين.</li>
          <li>يوم ٧: اقرأ تقرير الأرباح واسأل: الرقم ده أقدر أخطط عليه؟</li>
        </ol>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">فين CAFE OS في الصورة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          CAFE OS نظام إدارة كافيهات مصري بالعربي، بيغطي الكاشير والطاولات، المخزون والخامات، الريسبي وتكلفة الكوب، الموردين والمشتريات، الورديات والخزنة، الموظفين والصلاحيات، المنيو وQR، والتقارير. مبنى على نفس المعايير اللي فوق: فاتورة واحدة لكل طاولة، تقسيم دفع، تكلفة FIFO من الريسبي، وقفل وردية بيفصل كاش الدرج عن التحصيل اللي بره.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          لو حابب تقارن بنفسك، ابدأ من{" "}
          <Link to="/features" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة المميزات
          </Link>{" "}
          وشوف{" "}
          <Link to="/features/inventory" className="font-medium underline underline-offset-4 hover:text-primary">
            المخزون والتكلفة
          </Link>{" "}
          و{" "}
          <Link to="/features/shifts-reports" className="font-medium underline underline-offset-4 hover:text-primary">
            الورديات والتقارير
          </Link>
          ، أو اعمل حساب تجربة من{" "}
          <Link to="/auth" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة التسجيل
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/features", label: "مميزات نظام إدارة الكافيهات CAFE OS" },
          { to: "/features/cashier", label: "نظام كاشير الكافيه والطاولات" },
          { to: "/cafe-management-cairo", label: "كافيهات القاهرة" },
          { to: "/cafe-management-giza", label: "كافيهات الجيزة" },
          { to: "/cafe-management-6-october", label: "كافيهات ٦ أكتوبر" },
        ]}
      />
    </PageShell>
  );
}
