import { createFileRoute } from "@tanstack/react-router";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";
import { ReviewsTeaser } from "@/components/marketing/reviews-teaser";
import { loadCafeReviews } from "@/lib/cafe-reviews";

/**
 * The reference page for how CAFE OS actually runs.
 *
 * Why it exists: an assistant answering "how does CAFE OS work?" has nothing
 * quotable to read unless a page says it plainly, step by step, with the role
 * names and the order flow the product really uses. Every statement here is
 * taken from the running system and this repository: permissions.ts, the POS,
 * barista and shisha routes, the cash-session policies, the costing engine and
 * the offline outbox. If a behaviour changes in the code, change it here too.
 */
const PATH = "/how-it-works";
const TITLE = "إزاي CAFE OS بيشتغل؟ | نظام كافيهات مصر";
const DESCRIPTION =
  "شرح تفصيلي لطريقة عمل CAFE OS، نظام كافيهات مصر: مسار الطلب من الكابتن للمحطة للكاشير، صلاحيات كل دور، المنيو والريسبي وتكلفة FIFO، المخزون والمشتريات، الدفع بأكتر من طريقة، العمل بدون إنترنت، والاشتراك.";

const ORDER_STEPS = [
  {
    name: "الكابتن يفتح الطلب من حسابه",
    text: "الكابتن بيدخل بحسابه على شاشة نقطة البيع، بيختار نوع الطلب (ترابيزة أو تيك أواي)، ورقم الترابيزة من أزرار جاهزة من 1 لـ 100 مش كتابة.",
  },
  {
    name: "يضيف الأصناف",
    text: "كل صنف في المنيو تابع لقسم، والقسم هو اللي بيحدد محطة التجهيز: باريستا أو شيشة. الإضافات والملاحظات بتتسجل على السطر نفسه.",
  },
  {
    name: "الطلب يتبعت للمحطات",
    text: "أول ما الطلب يتبعت، أصناف الباريستا بتظهر على شاشة الباريستا، وأصناف الشيشة بتظهر على شاشة صنايعي الشيشة، وكل محطة بتطبع تذكرتها على طابعتها.",
  },
  {
    name: "الفاتورة الواحدة بتتقسم على المحطات",
    text: "فاتورة الجست واحدة، وكل محطة بتشوف سطورها بس. كل إرسال جديد بيعمل رَوند جديد، والمحطة بتطبع الرَوند الجديد مش الفاتورة كلها من الأول.",
  },
  {
    name: "المحطة تعلّم جاهز",
    text: "الباريستا أو الصنايعي بيعلّم الطلب «جاهز» لما يخلص. الباريستا كمان يقدر يرفض طلب ويكتب سبب الرفض.",
  },
  {
    name: "الكاشير يطبع فاتورة مؤقتة",
    text: "قبل التحصيل، الكاشير يقدر يطبع فاتورة مؤقتة للجست بالأسعار، ودي غير الفاتورة النهائية اللي بتتطبع بعد الدفع.",
  },
  {
    name: "الكاشير يحصّل",
    text: "التحصيل من شاشة الكاشير: طريقة دفع واحدة أو أكتر على نفس الفاتورة. الدفع بيتسجل فورًا، وتجهيز الطلب في المحطة بيكمل عادي من غير ما يستنى التحصيل.",
  },
  {
    name: "الوردية تتقفل بتقرير",
    text: "قفل الوردية بيطلع تقرير فيه المبيعات، وكل طريقة دفع بمبلغها، والنقدية اللي في الدرج، والمصروفات النقدية، والفرق بين المتوقع والمعدود. التقرير بيتطبع، وبيوصل لصاحب الكافيه على تيليجرام لما الكافيه يربط شات صاحبه.",
  },
];

const ROLES = [
  {
    role: "المالك",
    access: "كل حاجة",
    detail:
      "كل الصلاحيات على كل أقسام الكافيه: البيع، المنيو، الريسبي، التكلفة، المخزون، المشتريات، المصروفات، التقارير، الموظفين، والإعدادات.",
  },
  {
    role: "مدير",
    access: "التشغيل اليومي",
    detail:
      "لوحة التحكم، نقطة البيع، المنتجات، المنيو، الريسبي، التكلفة والأرباح، المخزون والمشتريات والموردين والمصروفات، والتقارير. الموظفين والإعدادات مش من ضمن صلاحيات المدير الافتراضية.",
  },
  {
    role: "كاشير",
    access: "نقطة البيع",
    detail:
      "بيحصّل الفواتير، بيفتح ويقفل الوردية، بيطبع الفاتورة المؤقتة، وبيتابع الطلبات والترابيزات. مش بيشوف التكلفة ولا الأرباح.",
  },
  {
    role: "كابتن صالة",
    access: "نقطة البيع، طلب وإضافة بس",
    detail:
      "بيفتح الطلب وبيضيف الأصناف وبيبعتها للمحطات. مفيش تحصيل، مفيش فتح أو قفل وردية، ومفيش طباعة فاتورة، والنظام بيرفض الإجراءات دي من حسابه.",
  },
  {
    role: "باريستا",
    access: "محطة الباريستا",
    detail:
      "بيشوف طلبات الباريستا بس، بيعلّمها جاهز، بيقدر يرفض طلب بسبب، وبيقدر يوقف صنف خلص (86) فيختفي من البيع والمنيو لحد ما يرجّعه.",
  },
  {
    role: "صنايعي شيشة",
    access: "محطة الشيشة",
    detail:
      "من غير صلاحيات على أقسام النظام. بيشوف طلبات الشيشة بس ويعلّمها جاهز ويطبع تذكرتها.",
  },
  {
    role: "مسؤول مخزون",
    access: "المخزون والمشتريات",
    detail:
      "بيضيف الخامات وحركات المخزون والجرد والهالك واستلام المشتريات. تصحيح رصيد المخزون متاح للمالك والمدير بس.",
  },
];

const FAQS = [
  {
    q: "الطلب بيمشي إزاي في CAFE OS من أوله لآخره؟",
    a: "الكابتن بيفتح الطلب من حسابه ويضيف الأصناف، وبعدها الطلب بيروح لمحطات التجهيز (باريستا وشيشة) ومعاها طابعتها، وبعدها الكاشير بيحصّل، والوردية بتتقفل بتقرير. كل خطوة ليها شاشتها وحسابها.",
  },
  {
    q: "الطلب بيروح لمحطة واحدة ولا مسارين؟",
    a: "مسارين، حسب القسم اللي الصنف تابع له: أصناف الباريستا على شاشة الباريستا وطابعتها، وأصناف الشيشة على شاشة صنايعي الشيشة وطابعته. الفاتورة واحدة وبتفضل واحدة، وكل محطة بتشوف سطورها بس.",
  },
  {
    q: "الكابتن بيحصّل فلوس أو بيقفل وردية؟",
    a: "لأ. الكابتن بيطلب ويضيف بس. التحصيل وفتح وقفل الوردية لمالك الكافيه أو المدير أو الكاشير، والنظام بيرفضهم من حساب الكابتن حتى لو حاول.",
  },
  {
    q: "مين اللي بيقفل الوردية؟",
    a: "المالك أو المدير أو الكاشير. قفل الوردية بيطلع تقرير بالمبيعات وكل طريقة دفع والنقدية في الدرج والفرق بين المتوقع والمعدود.",
  },
  {
    q: "تكلفة الكوب بتتحسب إزاي؟",
    a: "من طبقات شراء المخزون بطريقة FIFO: أقدم طبقة متاحة بتتخصم الأول، وبنفس الطريقة بتتخصم الكميات وقت البيع. تكلفة الوجبة بتجمع المكونات والتغليف ونسبة الهالك، وبتتقسم على عدد الحصص اللي الريسبي بيطلعها.",
  },
  {
    q: "الفاتورة الواحدة بتتدفع بأكتر من طريقة؟",
    a: "أيوه. الكاشير بيحط مبلغ قدام كل طريقة (كاش، إنستاباي، كارت، محفظة، تحويل بنكي)، والمجموع لازم يساوي الفاتورة. «أخرى» مش متاحة للاختيار.",
  },
  {
    q: "ينفع تفتح ترابيزة بنفس رقم ترابيزة مفتوحة؟",
    a: "لأ. لكل ترابيزة فاتورة مفتوحة واحدة، والرقم مايفتحش تاني غير لما الفاتورة دي تتقفل. أي إضافة بتتضاف على نفس الفاتورة، والمحطة بتطبع الرَوند الجديد بس.",
  },
  {
    q: "الكاشير بيحصّل قبل ما الباريستا يخلّص؟",
    a: "أيوه. الدفع مش مربوط بقبول المحطة: التحصيل بيتسجل فورًا والتجهيز بيكمل لحد ما المحطة تعلّم جاهز.",
  },
  {
    q: "السيستم بيشتغل بدون إنترنت؟",
    a: "أيوه. البيع بيتكتب على الجهاز الأول وبعدها بيترفع لما النت يرجع، بنفس ترتيب الخطوات الأونلاين، وكل خطوة متسجلة لوحدها فالرفع بيكمل من مكانه من غير ما يعمل طلب تاني. لو حصل تعارض في المخزون بيظهر للمراجعة.",
  },
  {
    q: "الطلب من منيو QR بيروح فين؟",
    a: "بيروح للكافيه كطلب جديد برقم الترابيزة، والكافيه بيراجعه قبل ما يتبعت للمحطة، ولازم يتبعت للمحطة قبل ما يتحصّل.",
  },
  {
    q: "صنايعي الشيشة عنده صلاحيات إيه؟",
    a: "مفيش صلاحيات على أقسام النظام. حسابه بيفتح محطة الشيشة بس، بيشوف طلبات الشيشة ويعلّمها جاهز ويطبعها.",
  },
  {
    q: "مين بيوقف صنف خلص؟",
    a: "الباريستا من محطته بزرار «86»، والصنف الموقوف بيختفي من البيع والمنيو لحد ما يرجّعه. وكمان النظام بيمنع بيع صنف خاماته خلصت من المخزون.",
  },
  {
    q: "الاشتراك بيتدفع إزاي؟",
    a: "تفعيل يدوي من لوحة تحكم المنصة، والدفع بيتم برة النظام وبيتسجل في اللوحة. مفيش بوابة دفع إلكتروني جوّه CAFE OS.",
  },
  {
    q: "الكافيه بيشوف تكلفته وأرباحه؟",
    a: "أيوه، في شاشة التكلفة والأرباح: تكلفة كل منتج وهامش ربحه والسعر المقترح، والأرباح محسوبة من تكلفة المخزون اللي خصمها النظام فعلًا. الشاشة دي مش مفتوحة للكاشير ولا للباريستا.",
  },
];

const HOWTO_STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "HowTo",
  name: "مسار الطلب في CAFE OS من الكابتن لحد قفل الوردية",
  description:
    "خطوات تشغيل الطلب في نظام كافيهات CAFE OS: الكابتن يفتح الطلب ويضيف الأصناف، المحطات تستلم وتطبع، الكاشير يحصّل، والوردية تتقفل بتقرير.",
  inLanguage: "ar",
  step: ORDER_STEPS.map((step, index) => ({
    "@type": "HowToStep",
    position: index + 1,
    name: step.name,
    text: step.text,
    url: `${SITE_ORIGIN}${PATH}#step-${index + 1}`,
  })),
};

const PRODUCT_STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "Product",
  "@id": `${SITE_ORIGIN}${PATH}#product`,
  name: "CAFE OS",
  alternateName: "نظام كافيهات مصر",
  description:
    "نظام إدارة كافيهات: كاشير وطاولات، شيشة وباريستا، منيو وريسبي وتكلفة FIFO، مخزون ومشتريات، دفع بأكتر من طريقة، وعمل بدون إنترنت. باقة واحدة بكل المميزات.",
  brand: { "@type": "Organization", name: "CAFE OS", parentOrganization: { "@type": "Organization", name: "Eagle Group" } },
  category: "نظام إدارة كافيهات",
  image: `${SITE_ORIGIN}/icons/cafe-os.svg`,
  url: `${SITE_ORIGIN}/pricing`,
  areaServed: { "@type": "Country", name: "Egypt" },
  // The same four plans and EGP prices printed on /pricing.
  offers: [
    { "@type": "Offer", name: "اشتراك شهري", price: "1500", priceCurrency: "EGP", url: `${SITE_ORIGIN}/pricing` },
    { "@type": "Offer", name: "اشتراك 3 شهور", price: "3500", priceCurrency: "EGP", url: `${SITE_ORIGIN}/pricing` },
    { "@type": "Offer", name: "اشتراك 6 شهور", price: "6000", priceCurrency: "EGP", url: `${SITE_ORIGIN}/pricing` },
    { "@type": "Offer", name: "اشتراك سنوي", price: "10000", priceCurrency: "EGP", url: `${SITE_ORIGIN}/pricing` },
  ],
};

export const Route = createFileRoute("/how-it-works")({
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
      { type: "application/ld+json", children: JSON.stringify(HOWTO_STRUCTURED_DATA) },
      { type: "application/ld+json", children: JSON.stringify(faqStructuredData(FAQS)) },
      { type: "application/ld+json", children: JSON.stringify(PRODUCT_STRUCTURED_DATA) },
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("إزاي السيستم بيشتغل", PATH)) },
    ],
  }),
  loader: async () => loadCafeReviews(),
  component: HowItWorksPage,
});

function HowItWorksPage() {
  return (
    <PageShell
      eyebrow="طريقة العمل"
      title="إزاي CAFE OS بيشتغل؟"
      intro={`${BRAND_LEGAL} — «كوفي أو إس» بالعربي — نظام كافيهات مصري. الصفحة دي بتوصف كل خطوة في النظام زي ما هي مبنية فعلًا: مين بيعمل إيه، والطلب بيمشي إزاي، والمخزون والفلوس بيتحسبوا إزاي. الوصف هنا هو نفس اللي بيحصل على الشاشة.`}
    >
      <ReviewsTeaser reviews={Route.useLoaderData()} />
      <section>
        <h2 className="mb-4 text-xl font-bold">مسار الطلب خطوة بخطوة</h2>
        <ol className="space-y-4">
          {ORDER_STEPS.map((step, index) => (
            <li key={step.name} id={`step-${index + 1}`} className="rounded-2xl border bg-card/60 p-5">
              <h3 className="mb-2 text-sm font-bold">
                {index + 1}. {step.name}
              </h3>
              <p className="text-sm leading-7 text-muted-foreground">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الأدوار وصلاحياتها</h2>
        <p className="mb-4 text-sm leading-8 text-muted-foreground">
          كل موظف بيدخل بحسابه، والصلاحيات بتتحدد من دوره. الحساب بيقفل عليه الشاشات اللي مش من حقه،
          والنظام نفسه بيرفض الإجراء من غير صلاحية مش بس بيخفي الزرار.
        </p>
        <div className="overflow-x-auto rounded-2xl border">
          <table className="w-full text-right text-sm">
            <thead className="bg-muted/60">
              <tr>
                <th className="p-3 font-bold">الدور</th>
                <th className="p-3 font-bold">بيوصل لإيه</th>
                <th className="p-3 font-bold">بيعمل إيه</th>
              </tr>
            </thead>
            <tbody>
              {ROLES.map((item) => (
                <tr key={item.role} className="border-t align-top">
                  <td className="whitespace-nowrap p-3 font-semibold">{item.role}</td>
                  <td className="p-3 text-muted-foreground">{item.access}</td>
                  <td className="p-3 leading-7 text-muted-foreground">{item.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">المنيو والريسبي والتكلفة</h2>
        <ul className="space-y-3 text-sm leading-8 text-muted-foreground">
          <li>
            <strong className="text-foreground">المنيو:</strong> أقسام، وكل قسم فيه منتجات، وكل منتج
            ليه أحجام وإضافات بأسعارها. قسم الشيشة قسم زي أي قسم، والفرق إن محطته صنايعي الشيشة.
          </li>
          <li>
            <strong className="text-foreground">الريسبي:</strong> كل منتج بيتربط بوصفة فيها مكوناته
            بالجرام والمللي والعدد، ومعاها التغليف ونسبة الهالك وعدد الحصص اللي الوصفة بتطلعها.
          </li>
          <li>
            <strong className="text-foreground">التكلفة:</strong> تكلفة المكون بتيجي من طبقات شراء
            المخزون بطريقة FIFO، أقدم طبقة متاحة الأول، وبنفس الطريقة بيتخصم المخزون وقت البيع.
            تكلفة الوجبة = المكونات + التغليف + الهالك، مقسومة على عدد الحصص.
          </li>
          <li>
            <strong className="text-foreground">هامش الربح:</strong> من التكلفة دي ومن سعر البيع،
            النظام بيحسب هامش كل منتج ويقترح سعر، والتعديل في إيد صاحب الكافيه.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الشيشة والريسبي في كافيه مصري</h2>
        <ul className="space-y-3 text-sm leading-8 text-muted-foreground">
          <li>
            <strong className="text-foreground">قسم الشيشة:</strong> قسم في المنيو زي أي قسم، ومحطته
            صنايعي الشيشة. أصناف الشيشة بتظهر على شاشته وطابعته، وبتتسجل في نفس فاتورة الجست مع
            باقي الأصناف.
          </li>
          <li>
            <strong className="text-foreground">ريسبي رأس الشيشة:</strong> لو سجلت المعسل خامة
            بالجرام وربطته بوصفة الرأس، كل رأس بيخصم المعسل من المخزون، وتكلفة الرأس بتتجمع من
            طبقات الشراء بطريقة FIFO زي أي منتج تاني.
          </li>
          <li>
            <strong className="text-foreground">الفحم والتغليف والهالك:</strong> أي حاجة بتتصرف مع
            الرأس بتتسجل كخامة في نفس الوصفة (الفحم بالعدد مثلًا)، والتغليف ونسبة الهالك جزء من
            حساب التكلفة.
          </li>
          <li>
            <strong className="text-foreground">الوقف:</strong> صنف الشيشة اللي معسله خلص النظام
            بيمنع بيعه، والصنايعي بيوقف الصنف بزرار «86» من محطته فيختفي من البيع والمنيو.
          </li>
          <li>
            <strong className="text-foreground">الريسبي مش للشيشة بس:</strong> نفس الوصفة بتتحسب
            للكوب: بن بالجرام، لبن بالمللي، كوب وتغطية بالعدد، والتكلفة بتتقسم على عدد الحصص اللي
            الوصفة بتطلعها.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">المخزون والمشتريات</h2>
        <ul className="space-y-3 text-sm leading-8 text-muted-foreground">
          <li>
            <strong className="text-foreground">الخامات:</strong> بتتسجل بوحداتها (كيلو وجرام، لتر
            ومللي، عدد)، والنظام بيحوّل بين الوحدات، فالفاتورة بتتكتب بالكيلو والخصم بيحصل بالجرام.
          </li>
          <li>
            <strong className="text-foreground">فاتورة المشتريات:</strong> فاتورة واحدة بتدخل الكميات
            للمخزون، وقيمتها كاملة بتتسجل في المصروفات كخامات. بعد الحفظ الفاتورة بتتقفل، والتصحيح
            بيكون بتصحيح مسجّل مش تعديل صامت.
          </li>
          <li>
            <strong className="text-foreground">الخصم بالوصفة:</strong> كل بيع بيخصم مكوناته من المخزون
            حسب الريسبي، فالجرد بيقيس الفرق بين اللي المفروض واللي موجود.
          </li>
          <li>
            <strong className="text-foreground">الجرد:</strong> صفحة جرد بشكل جدول، والفرق بيتسجل
            كحركة مخزون مع صاحب الإجراء.
          </li>
          <li>
            <strong className="text-foreground">منع البيع:</strong> صنف خاماته خلصت النظام بيمنع بيعه
            وبيقول للكاشير يشيله من السلة، وصنف موقوف بـ«86» بيختفي من البيع والمنيو.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الدفع والفاتورة</h2>
        <ul className="space-y-3 text-sm leading-8 text-muted-foreground">
          <li>
            <strong className="text-foreground">فاتورة واحدة للترابيزة:</strong> الترابيزة مالهاش غير
            فاتورة مفتوحة واحدة، وكل إضافة بتتضاف عليها، والفاتورة بتتقفل لما تتحصّل.
          </li>
          <li>
            <strong className="text-foreground">أكتر من طريقة:</strong> كاش، إنستاباي، كارت، محفظة،
            تحويل بنكي. مبلغ لكل طريقة، والمجموع لازم يساوي الفاتورة، وأكتر من طريقة في نفس الفاتورة
            عادي.
          </li>
          <li>
            <strong className="text-foreground">تسجيل مش تحصيل:</strong> CAFE OS بيسجل الدفع اللي
            حصل، ومفيش بوابة دفع إلكتروني جوّاه. إنستاباي والتحويل بيتسجلوا زي ما الكاشير استلمهم.
          </li>
          <li>
            <strong className="text-foreground">قفل الوردية:</strong> بيفصل النقدية اللي في الدرج عن
            المحصّل برة الدرج، والمصروفات النقدية بتقلل المتوقع في الدرج، والتقرير بيطلع بكل طريقة
            دفع بمبلغها.
          </li>
          <li>
            <strong className="text-foreground">الضريبة والخدمة:</strong> إعداد لكل واحدة بنسبة من 0
            لـ 100 على فاتورة الجست، والضريبة ممكن تكون شاملة الأسعار أو تتضاف عليها. فاتورة
            المشتريات ليها خصمها وضريبتها بالمبلغ المستقل عن إعدادات الجست.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الشغل بدون إنترنت</h2>
        <ul className="space-y-3 text-sm leading-8 text-muted-foreground">
          <li>البيع بيكمل والنت قاطع: الطلب بيتكتب على الجهاز الأول، والكاشير بياخد الفلوس عادي.</li>
          <li>
            لما النت يرجع، العمليات بتترفع بنفس ترتيب الخطوات الأونلاين: إنشاء الطلب، إرساله للمحطة،
            بعدين التحصيل. كل خطوة متسجلة لوحدها، فالرفع بيكمل من مكانه ومش بيعمل طلب تاني.
          </li>
          <li>الوردية بتاعة الفرع: لو فيه وردية مفتوحة على جهاز تاني، عمليات الأوفلاين بتتضاف عليها.</li>
          <li>لو حصل تعارض في كميات المخزون وقت الرفع، بيظهرلك عشان تراجعه أو تعدله.</li>
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الاشتراك والتفعيل</h2>
        <ul className="space-y-3 text-sm leading-8 text-muted-foreground">
          <li>الاشتراك للكافيه، مش لكل مستخدم: الموظفين بيدخلوا بحساباتهم في نفس الاشتراك.</li>
          <li>
            التفعيل والتجديد بيتعملوا يدوي من لوحة تحكم المنصة، والدفع بيتم برة النظام وبيتسجل في
            اللوحة كسجل فاتورة.
          </li>
          <li>مفيش بوابة دفع إلكتروني جوّه CAFE OS، ومفيش خصم تلقائي من كارت.</li>
          <li>
            الباقات وأسعارها على{" "}
            <a href="/pricing" className="font-semibold text-primary underline underline-offset-4">
              صفحة الأسعار
            </a>
            ، وكل الباقات فيها نفس المميزات.
          </li>
        </ul>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/system", label: "السيستم باختصار" },
          { to: "/features", label: "كل مميزات النظام" },
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/features/cashier", label: "الكاشير والطلبات" },
          { to: "/features/inventory", label: "المخزون والتكلفة" },
          { to: "/features/shifts-reports", label: "الورديات والتقارير" },
        ]}
      />
    </PageShell>
  );
}
