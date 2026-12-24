import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/features/shifts-reports";
const TITLE =
  "ورديات الكافيه وتقارير الأرباح وقفل الوردية | CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "ورديات كافيه منظمة: فتح وقفل وردية، فصل كاش الدرج عن الكاش اللي بره، مصروف نقدي، تقرير قفل الوردية على تيليجرام بعد ربط شات المالك، وصلاحيات لكل دور، وتقارير أرباح وتكلفة. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "قفل الوردية بيحسب إيه بالظبط؟",
    a: "المبيعات لكل طريقة دفع، الكاش اللي المفروض يكون في الدرج، الكاش اللي اتحصّل بره الدرج، المصروف النقدي اللي خرج، والفرق بين المتوقع والفعلي. والتقرير بيتطبع، وبيوصل على تيليجرام لما الكافيه يربط شات صاحبه.",
  },
  {
    q: "ليه بيفصل الكاش اللي في الدرج عن اللي بره؟",
    a: "لأن الإنستاباي والتحويل البنكي مش بيدخلوا الدرج. لو خلطتهم، الدرج بيطلع ناقص كل يوم والكاشير بيتحاسب على فلوس مش عنده. الفصل ده بيخلي المطابقة حقيقية.",
  },
  {
    q: "مين يقدر يقفل وردية؟",
    a: "المالك والمدير والكاشير. البارista والكابتن لا. والصلاحيات بتتحدد من عند المالك لكل حساب على حدة.",
  },
  {
    q: "في تقرير يومي؟",
    a: "التقارير على مستوى الوردية والجرد مش تقرير يومي آلي. تقدر تفتح تقارير الفترة اللي تحبها من شاشة التقارير، وكل قفل وردية بيطلع تقريره.",
  },
];

export const Route = createFileRoute("/features/shifts-reports")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("الورديات والتقارير", PATH)) },
    ],
  }),
  component: ShiftsPage,
});

function ShiftsPage() {
  return (
    <PageShell
      eyebrow="الورديات والتقارير"
      title="ورديات الكافيه والتقارير: من فتح الوردية لقفلها"
      intro="السؤال اللي بيتكرر كل يوم في الكافيه: الدرج فيه كام المفروض؟ ومين عليه الفرق؟ الوردية في CAFE OS مصممة تجاوب على السؤال ده قبل ما تقفل، والتقارير تجاوب على السؤال الأكبر: الكافيه بيكسب ولا بيشتغل وخلاص."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">الوردية من أولها لآخرها</h2>
        <ul className="list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>الكاشير بيفتح وردية، وكل العمليات بعد كده بتبقى مسجلة عليها.</li>
          <li>الطاولات والطلبات المفتوحة بتظهر على وردية اليوم، فمفيش طاولة قديمة من شفت سابق بتفضل معلقة.</li>
          <li>المصروف النقدي اللي بيخرج من الدرج بيتسجل كمصروف، فالمتوقع في الدرج بيقل بالقيمة دي.</li>
          <li>قفل الوردية بيطبع تقرير فيه تفصيل كل طريقة دفع، وبيوصل على تيليجرام لما الكافيه يربط شات صاحبه.</li>
          <li>أي وردية فيها فرق كبير بتظهر بوضوح، وفي تنبيه لو الدرج متوقع يبقى سالب.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">صلاحيات لكل دور</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          المالك بيحدد لكل حساب إيه اللي يشوفه وإيه اللي يعمله. الكابتن يطلب ويضيف، الكاشير يحصّل ويقفل، البارista يشوف طلباته، الصنايعي شيشة يشوف طلبات الشيشة بس، وأمين المخزن بيعمل الجرد. الصلاحيات دي مش رفاهية: كل صلاحية زيادة بتفتح باب لخطأ أو تسريب رقم.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">التقارير اللي بتفرق</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            { t: "مبيعات الفترة", d: "إجمالي المبيعات، عدد الفواتير، ومتوسط الفاتورة، مقسومين على طرق الدفع." },
            { t: "تكلفة وأرباح", d: "تكلفة الأصناف المبيعة وهامش الربح، على أساس تكلفة الريسبي الفعلية." },
            { t: "مشتريات ومصروفات", d: "فواتير الخامات والمصروفات النقدية، عشان تعرف فلوسك رايحة فين." },
            { t: "قفل الوردية", d: "كاش الدرج، الكاش اللي بره، المصروف، والفرق، مع طباعة وتقرير على تيليجرام بعد ربط شات المالك." },
            { t: "الجرد", d: "الكميات الفعلية مقابل الدفتري، والفرق والهالك، مع تقرير بعد كل جرد." },
            { t: "عمليات التشغيل", d: "مين فتح كل فاتورة، ومين عدّل، وإعادة طباعة مين، وسجل واضح للأحداث." },
          ].map((item) => (
            <div key={item.t} className="rounded-xl border p-4">
              <p className="mb-1 text-sm font-semibold">{item.t}</p>
              <p className="text-xs leading-6 text-muted-foreground">{item.d}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تقارير على تيليجرام بعد ربط الشات</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          كل كافيه بيربط شات تيليجرام خاص بيه بكود من إعدادات الكافيه، وبعدها تقرير قفل الوردية وتقرير الجرد بيوصلوا للمالك على تيليجرام من غير ما يفتح النظام. ده اللي بيخلي المالك يعرف إن فيه مشكلة قبل ما تكبر.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">اربط التقارير بالتشغيل</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          التقرير لوحده مش بيصلّح حاجة. لما تقرأ قفل وردية فيه فرق، شوف{" "}
          <Link to="/features/cashier" className="font-medium underline underline-offset-4 hover:text-primary">
            عمليات الكاشير
          </Link>{" "}
          في نفس الفترة، ولما تشوف تكلفة صنف عالية، راجع{" "}
          <Link to="/features/inventory" className="font-medium underline underline-offset-4 hover:text-primary">
            الريسبي وأسعار الخامات
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/features", label: "كل مميزات CAFE OS" },
          { to: "/features/cashier", label: "كاشير الكافيه والطاولات" },
          { to: "/cafe-management-cairo", label: "كافيهات القاهرة" },
          { to: "/blog/best-cafe-management-software-egypt", label: "دليل اختيار النظام" },
        ]}
      />
    </PageShell>
  );
}
