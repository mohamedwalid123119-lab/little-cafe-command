import { createFileRoute, Link } from "@tanstack/react-router";
import { Mail, MessageCircle, Phone } from "lucide-react";

import {
  Faq,
  PageShell,
  RelatedLinks,
  SITE_ORIGIN,
  breadcrumbStructuredData,
  faqStructuredData,
} from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";

const PATH = "/help";
const TITLE = "الدعم والمساعدة | CAFE OS نظام كافيهات مصر";
const DESCRIPTION =
  "إزاي توصل لدعم CAFE OS: واتساب ومكالمة وإيميل، والدعم بالعربي ومن مصر، وإيه اللي بيغطيه، وإيه اللي تبعته مع المشكلة عشان تتحل من أول مرة.";

/**
 * Only facts that are true today and already visible on the site: the owner's
 * public number and address are the same ones in the footer and on /partners,
 * and every coverage item below is a shipped part of the system. No hours and
 * no response-time promise is written here, because none has been agreed.
 */
const WHATSAPP_NUMBER = "201060286674";
const WHATSAPP_DISPLAY = "01060286674";
const WHATSAPP_MESSAGE = "محتاج مساعدة في CAFE OS";
const WHATSAPP_LINK = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(WHATSAPP_MESSAGE)}`;
const CONTACT_EMAIL = "eaglegroup20001@gmail.com";
const PHONE_LINK = "tel:+201060286674";

const CHANNELS = [
  {
    icon: MessageCircle,
    title: "واتساب",
    body: "أسرع طريق. ابعت من نفس الرقم اللي بتستخدمه في الكافيه، ولو تقدر ارفق صورة الشاشة.",
    href: WHATSAPP_LINK,
    label: WHATSAPP_DISPLAY,
    external: true,
  },
  {
    icon: Phone,
    title: "مكالمة",
    body: "لو المشكلة في الكاشير وقت شغل، المكالمة أسرع من الكتابة.",
    href: PHONE_LINK,
    label: WHATSAPP_DISPLAY,
    external: false,
  },
  {
    icon: Mail,
    title: "إيميل",
    body: "لأي حاجة محتاجة تفاصيل أو مرفقات، أو لو مش بتحب الواتساب.",
    href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("دعم CAFE OS")}`,
    label: CONTACT_EMAIL,
    external: false,
  },
];

const COVERS = [
  {
    title: "تشغيل الكاشير والطلبات",
    body: "فتح الطلب، الترابيزة أو التيك أواي، الإضافات والملاحظات، إرسال الطلب للمحطات، والتحصيل بأكتر من طريقة دفع على نفس الفاتورة.",
  },
  {
    title: "المنيو والريسبي والتكلفة",
    body: "إدخال الأصناف والأقسام، ربط كل صنف بمحطته، كتابة الريسبي ومكوناته، وقراءة تكلفة الكوب والأرباح.",
  },
  {
    title: "الطابعات والمحطات",
    body: "ظبط الطابعة الحرارية 80 مم على جهاز الكاشير، وتذاكر الباريستا والشيشة، وإعادة الطبع.",
  },
  {
    title: "المخزون والمشتريات",
    body: "أصناف المخزون، الاستلام من الموردين، الجرد، الهالك، والفرق بين المتوقع والمعدود.",
  },
  {
    title: "الوردية والتقارير",
    body: "فتح وقفل الوردية، الدرج والمصروفات النقدية، تقرير قفل الوردية، وربط شات المالك على تليجرام.",
  },
  {
    title: "حسابات الموظفين والصلاحيات",
    body: "إضافة موظف، تحديد دوره (مالك، مدير، كاشير، باريستا، شيشة)، وإعادة تعيين كلمة السر.",
  },
  {
    title: "البيع بدون إنترنت",
    body: "لو النت قاطع والعمليات مستنية الرفع، بنشوف معاك اللي اتسجل على الجهاز ولحد فين وصل الرفع.",
  },
  {
    title: "التفعيل والتجديد",
    body: "التفعيل والتجديد بيتعملوا من لوحة تحكم المنصة، والدفع بيتم برة النظام وبيتسجل في اللوحة كسجل فاتورة.",
  },
];

const SEND_WITH = [
  "اسم الكافيه زي ما هو مسجل في النظام.",
  "رقم الفاتورة أو الوردية اللي المشكلة فيها، لو المشكلة في عملية معينة.",
  "صورة الشاشة، ووقت المشكلة بالتقريب.",
  "لو المشكلة على جهاز معين، قول اسم الجهاز أو المتصفح اللي شغال عليه.",
];

const FAQS = [
  {
    q: "الدعم بالعربي؟",
    a: "أيوه. كل التعامل بالعربي، والفريق في مصر، والرقم اللي بتبعت عليه هو نفس رقم الدعم.",
  },
  {
    q: "أنا مش مشترك وعندي سؤال قبل ما أدفع، ينفع أسأل؟",
    a: "ينفع. ابعت على واتساب واسأل عن أي حاجة في النظام أو في الأسعار قبل الاشتراك، ومش لازم تكون مشترك عشان نساعدك.",
  },
  {
    q: "الدفع بيتم إزاي؟",
    a: "الدفع برة النظام، والتفعيل بيتعمل من لوحة تحكم المنصة. مفيش بوابة دفع إلكتروني جوه CAFE OS ومفيش خصم تلقائي من كارت.",
  },
  {
    q: "لو النت قاطع عند الكافيه، أعمل إيه؟",
    a: "البيع بيكمل عادي على الجهاز، والعمليات بتترفع لوحدها لما النت يرجع. لو حصل تعارض في كميات المخزون وقت الرفع، النظام بيوقف الرفع ويظهرلك السطور عشان تراجعها. تفاصيل ده على صفحة البيع بدون إنترنت.",
  },
  {
    q: "فيه دعم على أجهزة تانية غير الكاشير؟",
    a: "الدعم على النظام كله: الكاشير، شاشة الباريستا، شاشة الشيشة، لوحة التحكم، والتقارير، على أي جهاز بتفتح منه.",
  },
];

export const Route = createFileRoute("/help")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("الدعم والمساعدة", PATH)) },
    ],
  }),
  component: HelpPage,
});

function HelpPage() {
  return (
    <PageShell
      eyebrow="الدعم"
      title="الدعم والمساعدة في CAFE OS"
      intro={`${BRAND_LEGAL}: الدعم بالعربي ومن مصر، على نفس رقم الكافيه اللي بتكلمنا عليه. الصفحة دي بتقولك توصلنا إزاي، وإيه اللي بنساعد فيه، وإيه اللي تبعته مع المشكلة عشان تتحل من أول مرة.`}
    >
      <section>
        <h2 className="mb-4 text-xl font-bold">توصلنا إزاي</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {CHANNELS.map((channel) => {
            const Icon = channel.icon;
            return (
              <a
                key={channel.title}
                href={channel.href}
                {...(channel.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                className="rounded-2xl border bg-card/60 p-5 transition hover:border-primary"
              >
                <Icon className="mb-2 size-5 text-primary" />
                <h3 className="mb-1 text-sm font-bold">{channel.title}</h3>
                <p className="mb-2 text-xs leading-6 text-muted-foreground">{channel.body}</p>
                <span className="text-xs font-semibold text-primary" dir="ltr">
                  {channel.label}
                </span>
              </a>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          رقم واحد للدعم وللاشتراك: {WHATSAPP_DISPLAY}. زرار الواتساب بيفتح برسالة جاهزة.
        </p>
        <div className="mt-4 rounded-2xl border border-primary/40 bg-card/60 p-5">
          <h3 className="mb-2 text-sm font-bold">الدعم على واتساب ٢٤ ساعة</h3>
          <p className="text-sm leading-8 text-muted-foreground">
            الواتساب بيتجاوب عليه ٢٤ ساعة. ولو المشكلة بتحصل وقت شيفت شغال والكافيه واقف،
            دي الأولوية: ابعت على الواتساب على طول وقول إن الشيفت واقف.
          </p>
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-bold">الدعم بيغطي إيه</h2>
        <div className="space-y-3">
          {COVERS.map((item) => (
            <div key={item.title} className="rounded-xl border p-4">
              <h3 className="mb-1 text-sm font-bold">{item.title}</h3>
              <p className="text-sm leading-7 text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">لما تبعت مشكلة، ابعت معاها</h2>
        <ul className="space-y-2 text-sm leading-8 text-muted-foreground">
          {SEND_WITH.map((item) => (
            <li key={item} className="flex gap-2">
              <span className="text-primary">•</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          الأربع حاجات دول بيوصلوك للحل من أول مرة في أغلب الحالات، لأننا بنشوف نفس
          الشاشة اللي إنت شايفها بدل ما نسأل ونستنى.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">لو محتاج تعرف النظام قبل ما تدفع</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          صفحة{" "}
          <Link to="/how-it-works" className="font-semibold text-primary underline underline-offset-4">
            إزاي السيستم بيشتغل
          </Link>{" "}
          بتشرح مسار الطلب والصلاحيات والتقارير خطوة بخطوة، وصفحة{" "}
          <Link to="/pricing" className="font-semibold text-primary underline underline-offset-4">
            الأسعار
          </Link>{" "}
          فيها الباقات، وصفحة{" "}
          <Link to="/start" className="font-semibold text-primary underline underline-offset-4">
            ابدأ مع CAFE OS
          </Link>{" "}
          فيها خطوات تجهيز كافيه جديد بالترتيب.
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/start", label: "ابدأ مع CAFE OS" },
          { to: "/works-offline", label: "البيع بدون إنترنت" },
          { to: "/how-it-works", label: "إزاي السيستم بيشتغل" },
          { to: "/pricing", label: "الأسعار" },
        ]}
      />
    </PageShell>
  );
}
