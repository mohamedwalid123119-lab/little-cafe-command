import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/features/qr-menu";
const TITLE =
  "منيو QR وطلب من الترابيزة بدون تطبيق | CAFE OS | نظام كافيهات مصر";
const DESCRIPTION =
  "منيو الكافيه أونلاين بلينك وQR: الجست يشوف المنتجات والأسعار ويطلب من الترابيزة، والطلب يوصل للكاشير والبارista برقم الطاولة. بدون تطبيق ينزل وبدون عمولة على الطلبات. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "الجست محتاج ينزل تطبيق؟",
    a: "لأ. بيمسح كود QR على الطاولة أو يفتح لينك المنيو من المتصفح، ويشوف المنتجات والأسعار ويطلب. مفيش تحميل ولا تسجيل.",
  },
  {
    q: "الطلب بيروح فين؟",
    a: "الطلب بيوصل للكاشير ولسيشن البارista برقم الطاولة، وبيطبع على تيكت البارista. الفاتورة بتفضل مفتوحة على الطاولة، وأي إضافة تانية بتروح على نفس الفاتورة.",
  },
  {
    q: "المنيو بيتحدث إزاي؟",
    a: "من نفس النظام. تغيّر السعر أو تخفي صنف خلص، التغيير بيظهر في المنيو على طول، ومفيش منيو مطبوع قديم بيبيع بسعر غلط.",
  },
  {
    q: "النظام بياخد عمولة على الطلبات؟",
    a: "لأ. الطلبات من منيو الكافيه بتيجي للكافيه نفسه، ومفيش عمولة على الطلب. ده فرق مهم عن تطبيقات التوصيل اللي بتاخد نسبة من كل أوردر.",
  },
];

export const Route = createFileRoute("/features/qr-menu")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("المنيو وQR", PATH)) },
    ],
  }),
  component: QrMenuPage,
});

function QrMenuPage() {
  return (
    <PageShell
      eyebrow="المنيو الرقمي"
      title="منيو الكافيه بلينك وQR، والطلب من الترابيزة"
      intro="المنيو المطبوع بيتغير بالسعر وبالغلط وبالطبعة الجديدة. والمنيو الرقمي مش بس شكل أحسن: هو اللي بيخلي الجست يطلب من غير ما يستنى حد، وبيخلي الطلب يوصل للبارista وهو لسه قاعد على الطاولة."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">منيو واحد بيتحدث من مكان واحد</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          كل منتج في CAFE OS ليه صورة ووصف وسعر وتصنيف، والمنيو بيتولد تلقائيًا على لينك خاص بالكافيه. بتغيّر السعر مرة واحدة، وبتخفي المنتج اللي خلص بضغطة، فالمنيو اللي الجست شايفه هو نفس المنيو اللي الكاشير بيبيع بيه. مفيش منيو قديم معلّق على الترابيزة بيبيع بسعر من الشهر اللي فات.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">QR على كل طاولة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          كل طاولة ليها كود QR، والجست بيمسحه بموبايله فيفتح منيو الكافيه والطلب بيتسجل على رقم الطاولة. مفيش تطبيق ينزل، ومفيش حساب يتعمل. الكافيه بيطبع الكود مرة واحدة ويحطه على الترابيزة.
        </p>
        <ul className="mt-3 list-disc space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>الطلب بيظهر للكاشير وللبارista في نفس اللحظة.</li>
          <li>تيكت البارista بيطبع برقم الطاولة والملاحظات.</li>
          <li>الفاتورة بتفضل مفتوحة، وأي إضافة بتروح عليها.</li>
          <li>تقدر تقفل الطلب من المنيو لو مش عايز الجست يطلب لوحده في وقت معين.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">ليه ده بيفرق في التكلفة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          في الكافيه الزحمة، الوقت اللي بيضيع في «حد ياخد الطلب» بيتحول لطاولات مش بتطلب. المنيو والطلب الذاتي بيقلل الضغط على الكابتن في الذروة، وبيخلي الطلبات تتسجل بدقة أكتر لأن الجست هو اللي بيختار صنفه بنفسه.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          وكمان المنيو بيفضل ملك للكافيه: اللينك بيشتغل على السوشيال ميديا، والطلبات بتوصل للكافيه من غير عمولة. لو الكافيه بيشتغل على تطبيقات توصيل كمان، ده قرار منفصل، لكن طلبات الترابيزة مش لازم تعدي على وسيط.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تبدأ إزاي</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          دخّل الأصناف والتصنيفات والأسعار، اطبع QR لكل طاولة، وشغّل المنيو. أول أسبوع راقب الأصناف اللي الناس بتطلبها من المنيو وما بتطلبهاش من الكاشير، ده بيديك فكرة عن اللي محتاج صورة أو وصف أوضح.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          شوف كمان{" "}
          <Link to="/features/cashier" className="font-medium underline underline-offset-4 hover:text-primary">
            كاشير الكافيه
          </Link>{" "}
          و{" "}
          <Link to="/features" className="font-medium underline underline-offset-4 hover:text-primary">
            كل المميزات
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/features/cashier", label: "نظام كاشير الكافيه والطاولات" },
          { to: "/features/inventory", label: "المخزون والريسبي وتكلفة الكوب" },
          { to: "/cafe-management-giza", label: "كافيهات الجيزة" },
          { to: "/blog/best-cafe-management-software-egypt", label: "دليل اختيار النظام" },
        ]}
      />
    </PageShell>
  );
}
