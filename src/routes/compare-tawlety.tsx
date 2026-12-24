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

const PATH = "/compare-tawlety";
const TITLE = "CAFE OS مقابل Tawlety (طاولاتي) — مقارنة أنظمة إدارة الكافيهات في مصر";
const DESCRIPTION = "مقارنة بين CAFE OS وTawlety (طاولاتي) في إدارة الكافيهات في مصر: كاشير، مخزون، وصفات، تكلفة الكوب، ورديات، صلاحيات، منيو QR، والأسعار المعلنة — بمصدر من موقع كل نظام.";
const COMPETITOR = "Tawlety (طاولاتي)";
const SOURCE = "https://tawlety.com";

/** One row of the comparison: what the vendor's own site says, and what CAFE OS says. */
const ROWS: { topic: string; us: string; them: string }[] = [
  { topic: "كاشير", us: "ريسبي لكل منتج، وهامش ربحه ظاهر مع الصنف", them: "غير معلن" },
  { topic: "مخزون", us: "خامات بالكيلو والجرام وجرد بشكل جدول", them: "غير معلن" },
  { topic: "وصفات", us: "ريسبي لكل منتج، وهامش ربحه ظاهر مع الصنف", them: "غير معلن" },
  { topic: "تكلفة الكوب", us: "تكلفة الكوب من أسعار الخامات الفعلية", them: "غير معلن" },
  { topic: "FIFO", us: "مش مكتوب على الموقع", them: "غير معلن" },
  { topic: "ورديات", us: "شفتات وخزنة + تقرير قفل الوردية على تيليجرام", them: "«إغلاق وردية نظيف»" },
  { topic: "صلاحيات", us: "صلاحيات لكل دور، والنظام بيرفض الإجراء من غير صلاحية", them: "٥ أدوار، كل واحد بيشوف اللي يخصه" },
  { topic: "منيو QR", us: "منيو QR والطلب من الترابيزة", them: "منيو QR والضيف بيطلب للمطبخ بدون تطبيق" },
  { topic: "أسعار معلنة", us: "1,500 شهري · 3,500/3 شهور · 6,000/6 شهور · 10,000/سنة", them: "باقة البداية مجاناً (5 مستخدمين/15 طاولة/200 منتج) · باقتان مدفوعتان بدون سعر معلن" },
  { topic: "مدة التجربة", us: "٧ أيام تجربة على كافيهك", them: "مجاناً وبدون بطاقة ائتمان" },
];

const BETTER = [
  "باقة بداية مجانية دائمة (5 مستخدمين/15 طاولة/200 منتج) — إحنا مبنقدّمش باقة مجانية.",
  "٥ أدوار محددة، كل دور بيشوف اللي يخصه.",
  "الطلب من الترابيزة للمطبخ بدون تطبيق، زي ما عندنا.",
];

const FAQS = [
  {
    q: "إيه الفرق بين CAFE OS وTawlety؟",
    a: "Tawlety بيعلن ورديات وصلاحيات ومنيو QR وباقة مجانية للبداية. CAFE OS بيعلن ريسبي وتكلفة كوب وهامش ربح، ومخزون بالكيلو والجرام، وقسم شيشة، وتقرير قفل الوردية على تيليجرام.",
  },
  {
    q: "Tawlety مصري؟",
    a: "لأ، شركة أردنية ودعمها +962، ومصر مش سوقها المعلن — ده مذكور في المصفوفة المفحوصة.",
  },
  {
    q: "مين أرخص؟",
    a: "Tawlety عنده باقة بداية مجانية، والباقتين المدفوعتين بدون سعر معلن على الموقع. CAFE OS: 1,500 شهري حتى 10,000 في السنة، وتجربة ٧ أيام.",
  },
];

export const Route = createFileRoute("/compare-tawlety")({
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
