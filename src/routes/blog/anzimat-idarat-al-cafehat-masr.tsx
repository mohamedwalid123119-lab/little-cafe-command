import { createFileRoute, Link } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";

const PATH = "/blog/anzimat-idarat-al-cafehat-masr";
const TITLE = "أفضل أنظمة إدارة الكافيهات في مصر: مقارنة عملية | نظام كافيهات مصر";
const DESCRIPTION =
  "مقارنة عملية لأشهر أنظمة إدارة الكافيهات في مصر: Foodics وOrdic وRaidly وNawel وغيرها، بمعايير الاختيار وأسئلة قبل الاشتراك — بدون أسعار وبدون ترتيب مدفوع. · نظام كافيهات مصر";

const FAQS = [
  {
    q: "إيه الفرق بين أنظمة إدارة الكافيهات اللي في مصر؟",
    a: "أغلبها بيغطي الكاشير والطلبات، والفرق الحقيقي في عمق المخزون والريسبي وتكلفة الكوب، وفي الورديات والخزنة والصلاحيات، وفي اللغة اللي فريقك بيشتغل بيها. في ناس بتحتاج كاشير سريع، وفي ناس محتاجة تعرف ربحها الحقيقي.",
  },
  {
    q: "أقارن بين الأنظمة إزاي من غير ما أضيع وقت؟",
    a: "ابدأ بثلاث أسئلة: هل النظام بيحسب تكلفة الصنف من الريسبي؟ هل بيقفل الوردية بتفصيل طرق الدفع؟ هل بيشتغل لو النت فصل؟ الإجابات دي بتفرز أغلب الأنظمة قبل ما تشوف أي حاجة تانية.",
  },
  {
    q: "هل أشهر نظام هو الأنسب لكافيهي؟",
    a: "مش بالضرورة. النظام الأشهر غالبًا مبني لمطاعم أو لسوق مختلف، وممكن يكون فيه مميزات مش هتستخدمها. الأنسب هو اللي بيحل مشكلتك الأساسية بأقل تعقيد على فريقك.",
  },
  {
    q: "أقدر أنقل بياناتي لو قررت أغيّر النظام؟",
    a: "اسأل عن ده قبل الاشتراك: هل فيه تصدير للمبيعات والمخزون والفواتير، وبأي صيغة؟ النظام اللي مش بيسمح بتصدير بياناتك بيخليك مربوط بيه حتى لو مش مقتنع.",
  },
];

const ARTICLE_STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "Article",
  headline: TITLE,
  description: DESCRIPTION,
  inLanguage: "ar",
  datePublished: "2026-12-26",
  dateModified: "2026-12-26",
  mainEntityOfPage: `${SITE_ORIGIN}${PATH}`,
  author: { "@type": "Organization", name: "CAFE OS" },
  publisher: {
    "@type": "Organization",
    name: "CAFE OS",
    logo: { "@type": "ImageObject", url: `${SITE_ORIGIN}/icons/cafe-os.svg` },
  },
};

const COMPARISON = [
  {
    name: "Foodics",
    strength: "منظومة كاملة: كاشير، منيو، مخزون، طاولات، ولاء، وربط بتطبيقات التوصيل",
    watch: "أكبر من احتياج كافيه صغير، ومحتاج إدارة بتستخدمه فعلًا",
  },
  {
    name: "Ordic (أوردك)",
    strength: "بداية سريعة، منيو QR، وشاشة بار وكاشير بمقسّم، وعربي كامل",
    watch: "اسأل عن عمق المخزون والريسبي وتكلفة الكوب",
  },
  {
    name: "Raidly",
    strength: "معروف في الكافيهات، وباقات بتتقسم حسب الفروع والموظفين",
    watch: "اسأل عن تكلفة الكوب وطريقة صرف الخامات",
  },
  {
    name: "Nawel (ناول)",
    strength: "تشغيل المطبخ ودورة الطلب والتنبيهات",
    watch: "تركيزه على المطبخ أكتر من التكاليف",
  },
  {
    name: "Pulsar (بولسار)",
    strength: "دعم محلي وجهاز نقاط بيع جاهز",
    watch: "اسأل عن التقارير وتكلفة الصنف",
  },
  {
    name: "Al Shohab (الشهب العالية)",
    strength: "جهاز وبرنامج من مكان واحد",
    watch: "اسأل عن المنيو والريسبي",
  },
  {
    name: "AHWA OS",
    strength: "بساطة: QR على الترابيزة وطلب من موبايل الويتر",
    watch: "مش بديل كامل للمخزون والتكاليف",
  },
  {
    name: "CAFE OS",
    strength: "تكلفة الكوب FIFO والربح الحقيقي، بالعربي، مع مخزون وورديات ومنيو QR",
    watch: "أحدث نظام في القايمة، فاسأل عن كافيه بيستخدمه",
  },
];

export const Route = createFileRoute("/blog/anzimat-idarat-al-cafehat-masr")({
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
      {
        type: "application/ld+json",
        children: JSON.stringify(breadcrumbStructuredData("مقارنة الأنظمة", PATH)),
      },
    ],
  }),
  component: ArticlePage,
});

function ArticlePage() {
  return (
    <PageShell
      eyebrow="مقارنة"
      title="أفضل أنظمة إدارة الكافيهات في مصر"
      intro="لو بتدير كافيه في مصر، الكاشير بقى أقل حاجة محتاجها. المشكلة الحقيقية مش «أحاسب الزبون إزاي»، المشكلة إنك تعرف فلوسك فين: الكوب بيكلفك كام بعد الهدر واللبن المسكوب، المخزن فيه إيه فعلًا، الوردية قفلت على كام، ومين صرف إيه. المقال ده بيمشي على الأنظمة اللي شغالة في السوق المصري واحد واحد، بمعايير واضحة. الأسعار مش مكتوبة هنا بالقصد لأنها بتتغير وبتختلف حسب الفروع والموظفين."
    >
      <section>
        <h2 className="mb-3 text-xl font-bold">قبل ما تقارن: ٦ حاجات بتفرق فعلًا</h2>
        <div className="space-y-3 text-sm leading-8 text-muted-foreground">
          <p>
            <strong className="text-foreground">١. تكلفة الكوب الحقيقية:</strong> أي برنامج بيطبع فاتورة.
            القليل اللي بيربط المنتج بالوصفة، والوصفة بالخامات، والخامة بسعر شرائها. اسأل: البرنامج بيحسب
            التكلفة FIFO (الخامة القديمة بتتصرف بسعرها الأول) ولا متوسط تقريبي؟
          </p>
          <p>
            <strong className="text-foreground">٢. المخزون والجرد:</strong> المهم إن الجرد يكون شاشة تقدر
            تعدّل فيها، وإن الفرق يظهر في تقرير، وإن فاتورة الشراء تدخل المخزن والمصروفات في نفس الحركة.
          </p>
          <p>
            <strong className="text-foreground">٣. الورديات والدرج:</strong> النظام المحترم بيقفل الوردية
            بتفصيل طرق الدفع، وبيوريك العجز أو الزيادة، وبيمنع التعديل من غير صلاحية.
          </p>
          <p>
            <strong className="text-foreground">٤. العربي والمطبوعات:</strong> واجهة عربية مش كفاية.
            الفاتورة وطبعة الباريستا لازم يكونوا بالمصري وبالأسامي اللي فريقك بيفهمها.
          </p>
          <p>
            <strong className="text-foreground">٥. الأوفلاين:</strong> اسأل صريح: لو النت فصل، أقدر أبيع؟
            ولما يرجع، الطلبات بتترحّل لوحدها ولا بضيع؟
          </p>
          <p>
            <strong className="text-foreground">٦. الدعم والتدريب:</strong> مين بيرد على الواتساب الساعة ١١
            بالليل والكافيه مليان؟ ده بيفرق أكتر من أي ميزة في البروشور.
          </p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الأنظمة اللي شغالة في مصر</h2>
        <div className="space-y-5 text-sm leading-8 text-muted-foreground">
          <div>
            <h3 className="mb-1 text-base font-bold text-foreground">Foodics</h3>
            <p>
              شركة إقليمية كبيرة أصلها من السعودية، وليها حضور في مصر والإمارات والكويت والأردن. باقاتها
              متعددة وفيها كاشير سحابي ومنيو ومخزون وطاولات وولاء وربط بتطبيقات التوصيل. بتميل للمطاعم أكتر
              من الكافيهات الصغيرة، وميزاتها الكتير بتبقى مفيدة لما يكون عندك إدارة بتستخدمها فعلًا.
            </p>
            <p className="mt-1">
              <strong className="text-foreground">يناسب:</strong> مطاعم وسلاسل كبيرة، أو مكان عنده إدارة
              مركزية.
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-base font-bold text-foreground">Ordic (أوردك)</h3>
            <p>
              نظام مصري بيعتمد على منيو QR الضيف بيطلب منه من ترابيزته، والجرسون بيأكد الطلب، وشاشة للبار،
              وكاشير بيحصّل كاش أو كارت أو مقسّم، وفاتورة بتوصل للزبون على واتساب. بيقولوا إن التجهيز بياخد
              ١٠ دقايق وبيشتغل على أي جهاز، والواجهة عربي كامل.
            </p>
            <p className="mt-1">
              <strong className="text-foreground">يناسب:</strong> كافيه عايز يبدأ بسرعة من غير أجهزة غالية.
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-base font-bold text-foreground">Raidly</h3>
            <p>
              نظام مصري معروف في الكافيهات، وبيقسم الباقات حسب عدد الفروع وعدد الموظفين، فبيناسب الأماكن اللي
              بتكبر بالتدريج. اسمه متكرر عند ناس شغالة في السوق، وده بيسهّل إنك تلاقي حد بيستخدمه وتسأله بنفسك.
            </p>
            <p className="mt-1">
              <strong className="text-foreground">يناسب:</strong> كافيه أو سلسلة صغيرة بتفكر في فروع جديدة.
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-base font-bold text-foreground">Nawel (ناول)</h3>
            <p>
              منصة مصرية بتركز على تشغيل المطاعم: إدارة طلبات المطبخ، طابور التحضير، والتنبيهات، بالإضافة
              للكاشير. تركيزها على دورة الطلب جوه المطبخ أكتر من التكاليف.
            </p>
            <p className="mt-1">
              <strong className="text-foreground">يناسب:</strong> مطعم أو كافيه بيقدم أكل، والمطبخ عنده زحمة.
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-base font-bold text-foreground">Pulsar (بولسار)</h3>
            <p>
              من الأنظمة المصرية القديمة اللي بتشتغل بجهاز نقاط بيع وبرنامج معاه، ومنتشرة في المحلات
              والمطاعم الصغيرة. اللي يهمك هنا هو الدعم المحلي وسهولة تشغيل الموظفين الجدد.
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-base font-bold text-foreground">Al Shohab (الشهب العالية)</h3>
            <p>
              شركة مصرية بتقدم أنظمة نقاط بيع للمتاجر والمطاعم مع أجهزة وبرنامج. مناسبة لو عايز جهاز جاهز من
              مكان واحد بدل ما تجمّع الحل بنفسك.
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-base font-bold text-foreground">AHWA OS</h3>
            <p>
              نظام مصري بيركز على فكرة واحدة واضحة: QR على الترابيزة، الطلب يروح على موبايل الويتر، ولوحة
              للمالك. الفكرة بسيطة وسريعة الفهم لفريق صغير.
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-base font-bold text-foreground">CAFE OS</h3>
            <p>
              نظام من شركة إيجل جروب (الجيزة)، عربي بالكامل. فيه كاشير وطاولات، محطة باريستا بتطبع لوحدها،
              محطة شيشة منفصلة، مخزون وخامات وجرد، موردين وفواتير مشتريات، وصفات بتحسب تكلفة الكوب وهامشه
              على طريقة FIFO، ورديات ودرج وتسليم وردية بتفصيل طرق الدفع، تقارير أرباح، منيو QR الضيف بيطلب
              منه، ومود أوفلاين بيمزامن لما النت يرجع. كل كافيه بيدخل منيوه ووصفاته وأسعار خاماته بنفسه،
              والتجربة ٧ أيام من غير دفع.
            </p>
            <p className="mt-1">
              <strong className="text-foreground">يناسب:</strong> كافيه مصري عايز يعرف تكلفة الكوب والربح
              الحقيقي من أول يوم، وبيشتغل بالعربي.
            </p>
            <p className="mt-2 text-xs leading-7">
              CAFE OS هو أصغر وأحدث نظام في القايمة دي، وده بيبان في حاجتين: عدد الكافيهات اللي عليه لسه
              قليل، والميزات الجديدة بتتضاف باستمرار. اللي بيكسبه إنه مبني على مشاكل كافيهات مصرية من الأول،
              مش نسخة مترجمة.
            </p>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">مقارنة سريعة</h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead>
              <tr className="bg-muted/40">
                <th className="border p-2 font-semibold">النظام</th>
                <th className="border p-2 font-semibold">أقوى نقطة</th>
                <th className="border p-2 font-semibold">خد بالك من</th>
              </tr>
            </thead>
            <tbody className="text-muted-foreground">
              {COMPARISON.map((row) => (
                <tr key={row.name}>
                  <td className="border p-2 font-medium text-foreground">{row.name}</td>
                  <td className="border p-2">{row.strength}</td>
                  <td className="border p-2">{row.watch}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">٧ أسئلة اسألها لأي شركة قبل ما تشترك</h2>
        <ol className="list-decimal space-y-2 ps-6 text-sm leading-8 text-muted-foreground">
          <li>البرنامج بيحسب تكلفة الكوب إزاي بالظبط، وبأي طريقة صرف للخامات؟</li>
          <li>لو النت فصل، البيع بيكمل؟ والطلبات بتترحّل لوحدها؟</li>
          <li>مين بيدخل المنيو والوصفات وأسعار الخامات: أنا ولا فريقكم؟ وبتكلفة كام؟</li>
          <li>تقدر تطبع على الطابعة اللي عندي، ولا لازم أشتري واحدة معينة؟</li>
          <li>الفاتورة والطبعة بتطلع بالعربي وبأسماء فريقي؟</li>
          <li>لو حبيت أمشي، بياناتي بتطلع إزاي وبأي صيغة؟</li>
          <li>في كافيه في منطقتي بيستخدم النظام ده أقدر أروح أشوفه شغال؟</li>
        </ol>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الخلاصة</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          مفيش «أفضل نظام» واحد لكل الكافيهات. فيه نظام مناسب لحجمك ومشكلتك. لو مشكلتك إنك مش عارف الكوب
          بيكلفك كام، دوّر على نظام بيبدأ من الوصفة والتكلفة. لو مشكلتك إن الطلبات بتتوه بين الجرسون والبار،
          دوّر على نظام بيبدأ من الطلب والشاشات. ولو لسه فاتح، ابدأ بحاجة صغيرة وسهلة وابدأ تكبر معاها.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          لو حابب تشوف CAFE OS على أرض الواقع وتجربه على منيو كافيهك،{" "}
          <Link to="/auth" className="font-medium underline underline-offset-4 hover:text-primary">
            اعمل حساب تجربة من هنا
          </Link>
          .
        </p>
        <p className="mt-4 text-xs leading-7 text-muted-foreground">
          إفصاح: المقال ده مكتوب من فريق CAFE OS. ذكرنا الأنظمة التانية بوصف من مواقعها الرسمية ومن السوق،
          من غير أرقام ولا أسعار ولا ترتيب «الأفضل». لو عايز رأي من غير مصلحة، اسأل أكتر من كافيه بيستخدم كل
          نظام، وشوف بعينك في وردية حقيقية.
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/blog/best-cafe-management-software-egypt", label: "دليل اختيار نظام إدارة الكافيهات" },
          { to: "/compare-foodics", label: "CAFE OS ولا Foodics؟" },
          { to: "/features/inventory", label: "المخزون والتكلفة" },
          { to: "/cafe-management-cairo", label: "كافيهات القاهرة" },
          { to: "/cafe-management-giza", label: "كافيهات الجيزة" },
        ]}
      />
    </PageShell>
  );
}
