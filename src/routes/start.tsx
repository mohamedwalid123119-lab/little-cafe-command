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

const PATH = "/start";
const TITLE = "ابدأ مع CAFE OS | تجهيز كافيه جديد خطوة بخطوة";
const DESCRIPTION =
  "خطوات تجهيز كافيه جديد على CAFE OS بالترتيب: حساب الكافيه، الأقسام والمنتجات، المنيو، الريسبي والتكلفة، المخزون، الموظفين والصلاحيات، الطابعة، وأول وردية.";

/**
 * Every step below is a screen that exists in the running system, in the order
 * the product actually uses them. Nothing here promises a scheduled session, an
 * on-site visit or a setup service that is not agreed: the setup happens inside
 * the app, and the support channel on /help is where questions go.
 */
const STEPS = [
  {
    n: "١",
    title: "حساب الكافيه",
    body: "بتعمل حساب، وبتكتب اسم الكافيه ورقم الواتساب، والعملة جنيه مصري. الاشتراك للكافيه مش للمستخدم، فالموظفين بيدخلوا بحساباتهم جوه نفس الاشتراك.",
    where: "أول تسجيل",
  },
  {
    n: "٢",
    title: "الأقسام والمنتجات",
    body: "بتقسم المنيو أقسام (ساخن، بارد، شيشة، حلويات…)، وكل صنف تابع لقسم. القسم هو اللي بيحدد محطة التجهيز: باريستا أو شيشة، فالطلب بيعرف يروح فين لوحده.",
    where: "المنتجات والمنيو",
  },
  {
    n: "٣",
    title: "الأسعار والإضافات",
    body: "سعر كل صنف، والإضافات اللي بتتضاف على السطر، والملاحظات. الكاشير بيختار من الأزرار، مش بيكتب الأسعار بيده.",
    where: "المنيو",
  },
  {
    n: "٤",
    title: "الريسبي وتكلفة الكوب",
    body: "بتكتب مكونات كل مشروب بكمياتها، والنظام بيحسب تكلفة الكوب بأسلوب FIFO على دفعات الشراء، وبيطلعلك التكلفة والربح لكل صنف.",
    where: "الريسبي والتكلفة",
  },
  {
    n: "٥",
    title: "المخزون والموردين",
    body: "أصناف المخزون بوحداتها، استلام المشتريات من المورد، الجرد، والهالك. المخزون بيتخصم من الريسبي مع كل بيعة.",
    where: "المخزون والمشتريات",
  },
  {
    n: "٦",
    title: "الموظفين والصلاحيات",
    body: "بتضيف كل موظف بدوره: مالك، مدير، كاشير، باريستا، أو شيشة. كل دور بيشوف شاشته وسطوره بس، والمحطة مش بتشوف الفاتورة كلها.",
    where: "الموظفين",
  },
  {
    n: "٧",
    title: "الطابعة على جهاز الكاشير",
    body: "الطبع من كروم على طابعة حرارية 80 مم متوصلة بجهاز الكاشير، من غير برنامج وسيط. بتظبطها على الجهاز مرة واحدة، وبتجرب طبعة.",
    where: "إعدادات الجهاز",
  },
  {
    n: "٨",
    title: "أول وردية",
    body: "بتفتح وردية على الدرج، بتاخد أول طلب، بتحصّل، وبتقفل الوردية. تقرير القفل بيوريك المبيعات وكل طريقة دفع بمبلغها، والنقدية المتوقعة والفرق.",
    where: "الكاشير والتقارير",
  },
];

const TRAINING = [
  {
    title: "التدريب جوه النظام نفسه",
    body: "كل دور بيدخل على شاشته هو بس: الكاشير على نقطة البيع، الباريستا على شاشته، صنايعي الشيشة على شاشته، والمالك على التقارير والإعدادات. الموظف بيتعلم الشاشة اللي هيشتغل عليها، مش النظام كله.",
  },
  {
    title: "التجهيز بالترتيب اللي فوق",
    body: "لو بدأت بالريسبي قبل المنتجات، أو بالمخزون قبل الريسبي، هتحتاج ترجع. الترتيب مش شرط من عندنا: ده الترتيب اللي النظام بيعتمد عليه في حساب التكلفة وخصم المخزون.",
  },
  {
    title: "أسئلة أثناء التجهيز",
    body: "لو وقفت في خطوة، ابعت على واتساب من صفحة الدعم. تقدر تسأل قبل ما تشترك كمان، ومش لازم تكون مشترك عشان نساعدك.",
  },
];

const FAQS = [
  {
    q: "التجهيز بياخد وقت قد إيه؟",
    a: "مفيش مدة موحدة، لأنها بتتوقف على عدد الأصناف والريسبي عندك. اللي بيطوّل الشغل عادة هو كتابة الريسبي، لأن كل مشروب محتاج مكوناته بكمياتها.",
  },
  {
    q: "محتاج أجهزة معينة؟",
    a: "الكاشير بيفتح من المتصفح على كمبيوتر أو لابتوب. للطباعة محتاج طابعة حرارية 80 مم متوصلة بجهاز الكاشير، ودرج كاشير لو بتستخدمه. مفيش جهاز خاص لازم تشتريه مننا.",
  },
  {
    q: "ينفع أبدأ بصنف واحد أو قسم واحد؟",
    a: "ينفع. كتير بيبدأوا بقسم واحد وسعر واحد، وبيكملوا الباقي بعد ما يشغلوا الكاشير. المهم إن الصنف يكون له قسم، والقسم بيحدد محطته.",
  },
  {
    q: "لو عندي أكتر من فرع؟",
    a: "الفرع بيتضاف على نفس الاشتراك، وكل فرع له وردياته ومخزونه وتقاريره. تفاصيل الفروع على صفحة الفروع والاشتراكات.",
  },
  {
    q: "الاشتراك بيتفعل إزاي؟",
    a: "التفعيل بيتعمل يدوي من لوحة تحكم المنصة بعد الاتفاق، والدفع بيتم برة النظام وبيتسجل كسجل فاتورة. مفيش خصم تلقائي من كارت.",
  },
];

export const Route = createFileRoute("/start")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("ابدأ مع CAFE OS", PATH)) },
    ],
  }),
  component: StartPage,
});

function StartPage() {
  return (
    <PageShell
      eyebrow="البداية"
      title="ابدأ مع CAFE OS: تجهيز الكافيه خطوة بخطوة"
      intro={`${BRAND_LEGAL}: التجهيز بيتم جوه النظام بالترتيب اللي تحت، وكل خطوة بتفتح اللي بعدها. الصفحة دي مكتوبة من الشاشات اللي موجودة فعلًا، مش من خطة لسه ما اتعملتش.`}
    >
      <section>
        <h2 className="mb-4 text-xl font-bold">الخطوات بالترتيب</h2>
        <ol className="space-y-3">
          {STEPS.map((step) => (
            <li key={step.n} className="flex gap-3 rounded-xl border p-4">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                {step.n}
              </span>
              <span>
                <span className="block text-sm font-bold">{step.title}</span>
                <span className="block text-sm leading-7 text-muted-foreground">{step.body}</span>
                <span className="mt-1 block text-xs font-semibold text-primary">{step.where}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-bold">التدريب بيتم إزاي</h2>
        <div className="space-y-3">
          {TRAINING.map((item) => (
            <div key={item.title} className="rounded-2xl border bg-card/60 p-5">
              <h3 className="mb-2 text-sm font-bold">{item.title}</h3>
              <p className="text-sm leading-7 text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">قبل ما تبدأ</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          جهّز حاجتين قبل أول جلسة: قايمة الأصناف بأسعارها، ومكونات أشهر ٥ مشروبات عندك
          بكمياتها. الحاجتين دول بيخلوا خطوة الريسبي والتكلفة تمشي بسرعة، وبعدها الكاشير
          يبقى جاهز يبيع. لو مش عارف تبدأ منين،{" "}
          <Link to="/help" className="font-semibold text-primary underline underline-offset-4">
            الدعم
          </Link>{" "}
          على واتساب، والأسعار على{" "}
          <Link to="/pricing" className="font-semibold text-primary underline underline-offset-4">
            صفحة الباقات
          </Link>
          .
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/how-it-works", label: "إزاي السيستم بيشتغل" },
          { to: "/works-offline", label: "البيع بدون إنترنت" },
          { to: "/help", label: "الدعم والمساعدة" },
          { to: "/pricing", label: "الأسعار" },
        ]}
      />
    </PageShell>
  );
}
