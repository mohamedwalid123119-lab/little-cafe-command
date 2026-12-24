import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/features/inventory";
const TITLE =
  "إدارة مخزون الكافيه والريسبي وتكلفة الكوب | CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "إدارة مخزون كافيه بالجرام والكيلو، فواتير مشتريات تدخل المخزن والمصروفات، ريسبي لكل منتج، تكلفة كوب حقيقية بطريقة FIFO، وجرد في جدول مع سجل حركات كامل. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "إزاي النظام بيحسب تكلفة الكوب؟",
    a: "كل منتج على المنيو ليه ريسبي: الخامات والكميات اللي بتدخل فيه. النظام بيضرب الكميات في تكلفة الخامة الفعلية من فواتير الشراء، ويطلع تكلفة الكوب وهامش ربحه. لما سعر خامة يتغير، التكلفة بتتحدث لوحدها.",
  },
  {
    q: "الكيلو والجرام بيتحولوا إزاي؟",
    a: "بتشتري بالكيلو والنظام بيحوله للجرام في المخزون، فالريسبي بيتكتب بالجرام من غير كسور مربكة. سعر السطر في فاتورة الشراء هو إجمالي الكمية، والنظام بيستنتج سعر الوحدة.",
  },
  {
    q: "إيه فايدة إن التكلفة FIFO؟",
    a: "يعني الكمية اللي اتشترت الأول بتتصرف الأول بسعرها هي. فلو اشتريت خامة بسعر واشتريت تاني بسعر تاني، تكلفة الكوب بتبقى مبنية على اللي اتصرف فعلًا مش على متوسط تقديري، والفرق بيظهر في تقرير الأرباح.",
  },
  {
    q: "فواتير الشراء بتتحول مصروفات؟",
    a: "أيوه، فاتورة الشراء بتسجل الخامات في المخزن وبتتحول مصروف مشتريات خامات مرة واحدة. وأي تعديل على فاتورة شراء بيظهر إنها اتعدّلت، عشان الرقم ما يتغيرش من غير أثر.",
  },
];

export const Route = createFileRoute("/features/inventory")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("المخزون والتكلفة", PATH)) },
    ],
  }),
  component: InventoryPage,
});

function InventoryPage() {
  return (
    <PageShell
      eyebrow="المخزون والتكلفة"
      title="إدارة مخزون الكافيه وتكلفة الكوب الحقيقية"
      intro="معظم الكافيهات بتعرف المبيعات بدقة وبتحسب التكلفة بالتقدير: «اللبن بيخلص كده تقريبًا». الفرق بين التقدير والرقم الحقيقي هو نفسه الربح اللي بيدوب في آخر الشهر. الصفحة دي بتشرح إزاي المخزون والتكلفة شغالين في CAFE OS."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">الخامات والوحدات</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          الخامات بتتسجل بوحدات تشتغل بيها فعلًا: كيلو، جرام، لتر، عدد. بتشتري بالكيلو والنظام بيحتفظ بالكمية بالجرام، والريسبي بيتكتب بالجرام، فمفيش تحويل يدوي ولا أخطاء كسور. كل خامة ليها رصيد محسوب من حركاتها، مش رقم بيتكتب بالإيد.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">فاتورة شراء واحدة، ثلاث نتايج</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          لما تسجل فاتورة مشتريات، الخامات بتدخل المخزن، والمصروف بيتسجل تحت مشتريات الخامات، وتكلفة الخامة بتتحدث لآخر سعر شراء. مش محتاج تسجل نفس الفاتورة في مكانين. ولو فاتورة اتعدلت بعد التسجيل، النظام بيسجل إنها اتعدّلت عشان أي مراجعة بعدين تبان.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          الموردين عندك في دليل، والمشتريات كلها كاش ومحصّلة. مفيش آجل ولا أرصدة موردين مربكة، لأن ده اللي بيحصل فعلًا في أغلب الكافيهات الصغيرة.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الريسبي: من المنيو للتكلفة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          لكل منتج على المنيو ريسبي: كام جرام بن، كام مل لبن، الكوب نفسه، وأي إضافات. النظام بيحسب تكلفة الصنف من أسعار الخامات الفعلية، ويطلع الفرق بين سعر البيع والتكلفة. لما تشوف صنف مبيعاته عالية وهامشه ضعيف، تعرف إن المشكلة في الريسبي أو في سعر الشراء، مش في «السوق».
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          التكلفة بطريقة FIFO: الكمية الأقدم بتتصرف بسعرها الأول، فلما تشتري بن بسعر جديد، تكلفة الكوب بتعكس الخام اللي اتصرف فعلًا. ده اللي بيخلي رقم الربح قابل للتصديق.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الجرد والحركات والهالك</h2>
        <ul className="list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>الجرد في جدول: تدخل الكمية الفعلية وتشوف الفرق مع الرصيد الدفتري سطر بسطر.</li>
          <li>كل استلام وصرف وتسوية عبارة عن حركة في سجل، فتاريخ أي خامة قابل للتتبع.</li>
          <li>الهالك والتلف بيتسجلوا كحركة، فبتعرف الخامة بتتلف بكام ومين المسؤول عن الشفت.</li>
          <li>الرصيد السالب بيظهر بلون أحمر واضح بدل ما يتخفي، لأن الرصيد السالب غالبًا معناه استلام مش متسجل.</li>
          <li>تقارير المخزون والجرد بتوصل على تيليجرام للمالك بعد كل جرد، لما الكافيه يربط شات صاحبه.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تبدأ إزاي</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          ابدأ بالخامات اللي بتشتريها كل أسبوع، دخّل أسعارها من آخر فواتير، وبعدها اكتب ريسبي أهم ١٠ منتجات بس. أول جرد هيكشف الفرق الحقيقي، ومن هناك التكلفة بتبدأ تبقى رقم تقدر تبني عليه قرار.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          شوف كمان{" "}
          <Link to="/features/cashier" className="font-medium underline underline-offset-4 hover:text-primary">
            كاشير الكافيه
          </Link>{" "}
          و{" "}
          <Link to="/features/shifts-reports" className="font-medium underline underline-offset-4 hover:text-primary">
            الورديات والتقارير
          </Link>
          ، أو ابدأ من{" "}
          <Link to="/auth" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة التسجيل
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/features", label: "كل مميزات CAFE OS" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
          { to: "/blog/best-cafe-management-software-egypt", label: "دليل اختيار النظام" },
          { to: "/cafe-management-giza", label: "كافيهات الجيزة" },
        ]}
      />
    </PageShell>
  );
}
