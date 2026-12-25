import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";

const PATH = "/works-offline";
const TITLE = "CAFE OS بدون إنترنت | الكاشير بيكمل بيع والنت قاطع";
const DESCRIPTION =
  "إزاي كاشير CAFE OS بيكمل شغل ونت قاطع: الطلب بيتكتب على الجهاز، والعمليات بتترفع لوحدها لما النت يرجع بنفس ترتيبها ومن غير طلبات مكررة، والوردية والمخزون بيتصرفوا إزاي.";

/**
 * Written from the offline outbox and the POS routes, not from a promise:
 * the queue is replayed oldest first, one shift at a time, a sale refused for
 * stock holds everything behind it, and the banner on every screen shows how old
 * the data is. If the behaviour changes in the code, change it here.
 */
const HOW = [
  {
    title: "الطلب بيتكتب على الجهاز",
    body: "والنت قاطع، الكابتن بيفتح الطلب ويضيف الأصناف والإضافات زي العادي، والكاشير بياخد الفلوس. الطلب والدفع بيتسجلوا على الجهاز الأول، مش على السيرفر.",
  },
  {
    title: "كل خطوة متسجلة لوحدها",
    body: "إنشاء الطلب، إرساله للمحطة، والتحصيل: كل واحدة خطوة منفصلة في الطابور. عشان كده الرفع بيكمل من مكانه لو النت قطع تاني في النص، ومش بيعمل طلب تاني بدل اللي اترفع.",
  },
  {
    title: "الرفع بترتيب حدوثه",
    body: "لما النت يرجع، العمليات بتترفع من الأقدم للأحدث، وردية واحدة في المرة: بتفتح الوردية، بترفع مبيعاتها، وبعدين تقفلها لو كانت اتقفلت على الكاشير.",
  },
  {
    title: "الوردية بتاعة الفرع",
    body: "لو فيه وردية مفتوحة على جهاز تاني في نفس الفرع، عمليات الأوفلاين بتتضاف عليها، فالدرج واحد والتقرير واحد.",
  },
  {
    title: "تعارض المخزون بيتوقف ويظهرلك",
    body: "لو صنف خلص على السيرفر وقت الرفع، العملية اللي اتأثرت بتوقف اللي بعدها لحد ما تراجعها وتعدلها. النظام مش بيتخطى التعارض ويمشي، لأن ده بيفسد المخزون والتكلفة.",
  },
  {
    title: "بانر بيقولك إنت أوفلاين وقد إيه البيانات قديمة",
    body: "على كل شاشة، لما النت يقطع بيظهر بانر فيه آخر وقت اتحدثت فيه البيانات. أرقام قديمة شكلها حي بتضلّل، فالنظام بيقولها صريح.",
  },
];

const FAQS = [
  {
    q: "البيع بيشتغل بدون إنترنت فعلًا؟",
    a: "أيوه. الكاشير بيكمل يبيع ويحصّل والنت قاطع، والعمليات بتترفع لوحدها لما النت يرجع. ده مش وضع طوارئ مؤقت: النظام مبني إنه يشتغل كده.",
  },
  {
    q: "الطلبات بتتكرر لما النت يرجع؟",
    a: "لأ. كل خطوة من الطلب متسجلة لوحدها في الطابور، والرفع بيكمل من آخر خطوة اتقبلت على السيرفر. الطلب اللي اترفع مش بيترفع تاني.",
  },
  {
    q: "لو النت قطع وأنا بقفل الوردية؟",
    a: "قفل الوردية بيتسجل على الجهاز، وبيترفع بعد مبيعاتها بالترتيب. تقرير القفل بيظهر على الجهاز في الحالتين.",
  },
  {
    q: "المخزون بيتخصم وهو أوفلاين؟",
    a: "الخصم بيتم على السيرفر وقت الرفع. لو حصل تعارض في كمية صنف، الرفع بيقف عند العملية دي وبيظهرلك السطور عشان تراجعها، وباقي العمليات بتستنى لحد ما تحلها.",
  },
  {
    q: "إيه اللي محتاج إنترنت؟",
    a: "التفعيل والتجديد، وفتح النظام أول مرة على جهاز جديد، وأي شاشة بتقرأ بيانات لسه ما نزلتش على الجهاز ده. أول ما الجهاز يفتح النظام وهو متصل، البيع يشتغل أوفلاين عليه.",
  },
];

export const Route = createFileRoute("/works-offline")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:site_name", content: BRAND_SEARCH },
      { property: "og:type", content: "article" },
      { property: "og:locale", content: "ar_EG" },
      { property: "og:url", content: `${SITE_ORIGIN}${PATH}` },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [{ rel: "canonical", href: `${SITE_ORIGIN}${PATH}` }],
    scripts: [
      { type: "application/ld+json", children: JSON.stringify(faqStructuredData(FAQS)) },
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("البيع بدون إنترنت", PATH)) },
    ],
  }),
  component: OfflinePage,
});

function OfflinePage() {
  return (
    <PageShell
      eyebrow="بدون إنترنت"
      title="CAFE OS والبيع بدون إنترنت"
      intro={`${BRAND_LEGAL}: الكاشير بيكمل بيع والنت قاطع، والعمليات بتترفع لوحدها لما يرجع. الصفحة دي بتشرح اللي بيحصل بالظبط في كل حالة، من غير وعود: كل نقطة هنا موجودة في الكود اللي شغال.`}
    >
      <section>
        <h2 className="mb-4 text-xl font-bold">اللي بيحصل بالظبط</h2>
        <div className="space-y-3">
          {HOW.map((item) => (
            <div key={item.title} className="rounded-2xl border bg-card/60 p-5">
              <h3 className="mb-2 text-sm font-bold">{item.title}</h3>
              <p className="text-sm leading-7 text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">ليه ده مهم في كافيه مصري</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          الإنترنت في الكافيهات بيقطع، ووقت القطع بيكون فيه زباين واقفين على الكاشير. النظام
          اللي بيقف مع النت بيوقف الكافيه معاه، والنظام اللي بيكمل لازم يضمن حاجتين: إنه
          مايضيعش عملية، وإنه مايكررهاش لما يرجع. الاتنين دول هما سبب وجود الطابور
          والترتيب اللي فوق.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">تشوفه بنفسك</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          تفاصيل مسار الطلب والصلاحيات والتقارير على صفحة{" "}
          <Link to="/how-it-works" className="font-semibold text-primary underline underline-offset-4">
            إزاي السيستم بيشتغل
          </Link>
          ، والحاجات اللي النظام بيشتغل معاها (طابعة 80 مم، درج الكاشير، تقارير تليجرام) على صفحة{" "}
          <Link to="/works-with" className="font-semibold text-primary underline underline-offset-4">
            بيشتغل مع إيه
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/how-it-works", label: "إزاي السيستم بيشتغل" },
          { to: "/features/cashier", label: "كاشير الكافيه" },
          { to: "/start", label: "ابدأ مع CAFE OS" },
          { to: "/help", label: "الدعم والمساعدة" },
        ]}
      />
    </PageShell>
  );
}
