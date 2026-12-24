import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";
import { BRAND_LEGAL } from "@/components/marketing/brand";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

const PATH = "/compare-dexef";
const TITLE = "CAFE OS مقابل DEXEF — مقارنة أنظمة إدارة الكافيهات في مصر";
const DESCRIPTION = "مقارنة بين CAFE OS وDEXEF في إدارة الكافيهات في مصر: كاشير، مخزون، وصفات، تكلفة الكوب، ورديات، صلاحيات، منيو QR، والأسعار المعلنة — بمصدر من موقع كل نظام.";
const COMPETITOR = "DEXEF";
const SOURCE = "https://dexef.com";

/** One row of the comparison: what the vendor's own site says, and what CAFE OS says. */
const ROWS: { topic: string; us: string; them: string }[] = [
  { topic: "كاشير", us: "ريسبي لكل منتج، وهامش ربحه ظاهر مع الصنف", them: "غير معلن" },
  { topic: "مخزون", us: "خامات بالكيلو والجرام وجرد بشكل جدول", them: "مخزون تلقائي + صلاحية + تعدد مخازن وفروع" },
  { topic: "وصفات", us: "ريسبي لكل منتج، وهامش ربحه ظاهر مع الصنف", them: "غير معلن" },
  { topic: "تكلفة الكوب", us: "تكلفة الكوب من أسعار الخامات الفعلية", them: "غير معلن" },
  { topic: "FIFO", us: "مش مكتوب على الموقع", them: "«طرق تقييم المخزون» مذكورة في باقتي BLUE/RED بدون تسمية FIFO" },
  { topic: "ورديات", us: "شفتات وخزنة + تقرير قفل الوردية على تيليجرام", them: "حضور وانصراف وتوزيع ورديات" },
  { topic: "صلاحيات", us: "صلاحيات لكل دور، والنظام بيرفض الإجراء من غير صلاحية", them: "صلاحيات متدرجة: مبيعات / مشرف / مدير" },
  { topic: "منيو QR", us: "منيو QR والطلب من الترابيزة", them: "«العملاء يقدموا طلباتهم بأنفسهم» بدون ذكر QR" },
  { topic: "أسعار معلنة", us: "1,500 شهري · 3,500/3 شهور · 6,000/6 شهور · 10,000/سنة", them: "4,000 / 7,000 / 9,000 / 15,000 ج.م — ترخيص مدى الحياة" },
  { topic: "مدة التجربة", us: "٧ أيام تجربة على كافيهك", them: "٣٠ يوم تجربة مجانية" },
];

const BETTER = [
  "ترخيص مدى الحياة — مفيش تجديد سنوي. ده أنسب لو الكافيه بيفضّل يدفع مرة واحدة.",
  "٣٠ يوم تجربة، أطول من تجربتنا (٧ أيام).",
  "صفحة الأسعار عندهم بتعرض أربع باقات بأرقام واضحة.",
  "بيعلنوا الفاتورة الضريبية، وإحنا موقعنا مبيقولش حاجة عنها — وده سؤال أي كافيه مسجّل ضريبيًا.",
];

const FAQS = [
  {
    q: "إيه الفرق بين CAFE OS وDEXEF؟",
    a: "DEXEF بيعلن مخزون وتعدد فروع وورديات وصلاحيات وترخيص مدى الحياة. CAFE OS بيعلن ريسبي وتكلفة كوب وهامش ربح لكل منتج، ومنيو QR، وقسم شيشة — واللي مش مذكور على موقع DEXEF مكتوب هنا «غير معلن» مش «مفيش».",
  },
  {
    q: "أرخص مين؟",
    a: "أسعار DEXEF المعلنة: 4,000 / 7,000 / 9,000 / 15,000 ج.م ترخيص مدى الحياة. وأسعار CAFE OS: 1,500 شهري، 3,500 لمدة 3 شهور، 6,000 لمدة 6 شهور، 10,000 في السنة. المقارنة على الأرقام المنشورة، والقرار بيعتمد على مدة استخدامك.",
  },
  {
    q: "CAFE OS فيه ترخيص مدى الحياة؟",
    a: "لأ. CAFE OS اشتراك بمدة، وفيه تجربة ٧ أيام على كافيهك قبل أي دفع.",
  },
];

export const Route = createFileRoute("/compare-dexef")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData(TITLE, PATH)) },
    ],
  }),
  component: ComparePage,
});

function ComparePage() {
  return (
    <PageShell eyebrow="مقارنة" title={TITLE} intro={`${BRAND_LEGAL}. المقارنة دي على اللي منشور على موقع ${COMPETITOR} نفسه، والمصدر تحت. اللي مش مذكور على موقعهم مكتوب «غير معلن» — مش «مفيش».`}>
      <section>
        <h2 className="mb-3 text-xl font-bold">الجدول</h2>
        <div className="overflow-x-auto rounded-2xl border">
          <table className="w-full text-right text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="p-3 font-semibold">الموضوع</th>
                <th className="p-3 font-semibold">CAFE OS</th>
                <th className="p-3 font-semibold">{COMPETITOR}</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.topic} className="border-t align-top">
                  <td className="p-3 font-semibold">{row.topic}</td>
                  <td className="p-3">{row.us}</td>
                  <td className="p-3 text-muted-foreground">{row.them}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-7 text-muted-foreground">
          المصدر: موقع {COMPETITOR} الرسمي، اتفحص في ٢٤ ديسمبر ٢٠٢٦ —{" "}
          <a href={SOURCE} dir="ltr" className="font-medium underline underline-offset-4">
            {SOURCE}
          </a>
          . المعلومات دي بتاعتهم وممكن تتغير في أي وقت، راجعها عندهم قبل أي قرار.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إيه اللي {COMPETITOR} بيعمله أحسن مننا؟</h2>
        <ul className="space-y-2 text-sm leading-8 text-muted-foreground">
          {BETTER.map((item) => (
            <li key={item} className="rounded-xl border bg-card/50 px-4 py-2">
              {item}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">إيه اللي عندنا ومش عندهم (على حد موقعهم)؟</h2>
        <ul className="space-y-2 text-sm leading-8 text-muted-foreground">
          <li>ريسبي لكل منتج وتكلفة الكوب وهامش ربحه، بيتحدّثوا لوحدهم لما سعر الخامة يتغير.</li>
          <li>مخزون بالكيلو والجرام وجرد بشكل جدول، وفاتورة شراء واحدة بتزوّد المخزون وتحدّث التكلفة وتسجّل المصروف.</li>
          <li>قسم شيشة بشاشة وطابعة للصنايعي — ده خاص بالكافيهات المصرية اللي فيها شيشة.</li>
          <li>تقرير قفل الوردية على تيليجرام بعد ربط شات المالك.</li>
        </ul>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          التفاصيل الكاملة في{" "}
          <Link to="/system" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة السيستم
          </Link>{" "}
          و{" "}
          <Link to="/pricing" className="font-medium underline underline-offset-4 hover:text-primary">
            صفحة الأسعار
          </Link>
          .
        </p>
      </section>

      <ReviewsTeaser reviews={Route.useLoaderData()} />

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/system", label: "السيستم بالتفصيل" },
          { to: "/compare-foodics", label: "CAFE OS ولا Foodics؟" },
          { to: "/compare-loyverse", label: "CAFE OS ولا Loyverse؟" },
          { to: "/case-studies", label: "دراسات حالة" },
        ]}
      />
    </PageShell>
  );
}
