import { createFileRoute, Link } from "@tanstack/react-router";

import { Faq, PageShell, RelatedLinks, SITE_ORIGIN, breadcrumbStructuredData, faqStructuredData } from "@/components/marketing/page-shell";
import { BRAND_LEGAL, BRAND_SEARCH } from "@/components/marketing/brand";

const PATH = "/works-with";
const TITLE = "CAFE OS بيشتغل مع إيه | نظام كافيهات مصر";
const DESCRIPTION =
  "الحاجات اللي CAFE OS، نظام كافيهات مصر، بيشتغل معاها فعلًا: طابعة حرارية 80 مم من كروم، درج الكاشير والوردية، تقارير الشيفت على تليجرام بعد ربط شات المالك، إنستاباي وفودافون كاش كطرق دفع مسجلة، والعمل بدون إنترنت.";

/**
 * Only what the running system actually does. Every item here is a shipped
 * behaviour seen on the live app, not a roadmap item. Anything missing from
 * this list is not claimed anywhere on the site.
 */
const WORKS = [
  {
    title: "طابعة حرارية 80 مم",
    body: "الفواتير وتذاكر الباريستا والصنايعي بتطبع من كروم على طابعة حرارية 80 مم، من غير برنامج طبع وسيط. الطبع بيشتغل على جهاز الكاشير اللي عليه الطابعة.",
  },
  {
    title: "درج الكاشير",
    body: "الوردية بتفتح وتقفل على الدرج، وكل مبلغ داخل أو خارج بيتسجل باسمه، وتقرير قفل الوردية بيوريك المتوقع والفعلي والفرق بينهم قبل ما تقفل.",
  },
  {
    title: "تقارير الشيفت على تليجرام",
    body: "تقارير الشيفت بتتبعت على تليجرام بعد ربط شات الكافيه من الإعدادات برمز ربط. تقرير قفل الوردية والتقرير اليومي بيروحوا على الشات اللي تربطه، في الميعاد اللي بتحدده.",
  },
  {
    title: "إنستاباي وفودافون كاش",
    body: "على الفاتورة بتسجل طريقة الدفع: كاش، كارت، محفظة زي فودافون كاش، إنستاباي، أو تحويل بنكي، وتقدر تقسّم الفاتورة على أكتر من طريقة. النظام بيسجل الطريقة، والتحصيل بيتم في محفظتك أو حسابك زي ما هو.",
  },
  {
    title: "بدون إنترنت",
    body: "الكاشير بيكمل يبيع والنت قاطع، وأول ما النت يرجع النظام بيزامن العمليات لوحده. ولو حصل تعارض في الكميات بيظهرلك عشان تراجعه بنفسك.",
  },
];

const FAQS = [
  {
    q: "النظام بيوصل بطابعة الكاشير إزاي؟",
    a: "الطبع بيتم من كروم على الطابعة الحرارية 80 مم اللي متوصلة بجهاز الكاشير. مفيش برنامج وسيط بينهم، ومحتاج تظبط الطابعة على الجهاز مرة واحدة.",
  },
  {
    q: "الدفع بالفيزا أو المحفظة بيتحصل من جوه النظام؟",
    a: "لأ. CAFE OS بيسجل طريقة الدفع على الفاتورة بس، والتحصيل بيتم في محفظتك أو حسابك أو على ماكينة الكارت زي ما هو. ده اختياري عن قصد: الفلوس بتروح لك مباشرة.",
  },
  {
    q: "لو عندي حاجة مش في القايمة دي؟",
    a: "بنبنيها على الطلب. قوللنا الكافيه محتاج إيه، وبنشوفها معاك قبل ما تدفع أي حاجة.",
  },
];

export const Route = createFileRoute("/works-with")({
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
      { type: "application/ld+json", children: JSON.stringify(breadcrumbStructuredData("بيشتغل مع إيه", PATH)) },
    ],
  }),
  component: WorksWithPage,
});

function WorksWithPage() {
  return (
    <PageShell
      eyebrow="بيشتغل مع"
      title="CAFE OS بيشتغل مع إيه"
      intro={`${BRAND_LEGAL}: القايمة دي فيها بس الحاجات اللي شغالة فعلًا في النظام دلوقتي ومجرّبة. مفيش وعد بتكامل لسه ما اتعملش، ومفيش أسماء أجهزة أو شركات بنقول إننا متكاملين معاها وإحنا مش.`}
    >
      <section>
        <h2 className="mb-4 text-xl font-bold">الحاجات اللي شغالة</h2>
        <div className="space-y-4">
          {WORKS.map((item) => (
            <div key={item.title} className="rounded-2xl border bg-card/60 p-5">
              <h3 className="mb-2 text-sm font-bold">{item.title}</h3>
              <p className="text-sm leading-7 text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">والباقي؟</h2>
        <p className="text-sm leading-8 text-muted-foreground">
          أي حاجة مش موجودة في القايمة دي بنبنيها على الطلب. قوللنا كافيهك محتاج
          إيه بالظبط، وبنشوفها معاك قبل ما تشترك. الأسهل تبدأ بتجربة ٧ أيام على
          شغلك الحقيقي، وتشوف بنفسك النظام بيمسك إيه.
        </p>
        <p className="mt-3 text-sm leading-8 text-muted-foreground">
          لو محتاج تعرف النظام بيعمل إيه بالتفصيل، شوف{" "}
          <Link to="/system" className="font-semibold text-primary underline underline-offset-4">
            صفحة السيستم
          </Link>{" "}
          أو{" "}
          <Link to="/pricing" className="font-semibold text-primary underline underline-offset-4">
            صفحة الأسعار
          </Link>
          .
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-bold">الفاتورة الإلكترونية: إحنا فين بالظبط</h2>
        <p className="mb-3 text-sm leading-8 text-muted-foreground">
          الفاتورة اللي CAFE OS بيطبعها هي فاتورة تشغيل للكافيه: الأصناف والإضافات،
          والضريبة والخدمة لو مفعّلينهم في الإعدادات، وطريقة الدفع، واسم الكاشير والوردية.
          بتتطبع على الطابعة الحرارية، وبتتحفظ في تقارير الوردية والمبيعات.
        </p>
        <p className="mb-3 text-sm leading-8 text-muted-foreground">
          النظام <strong className="text-foreground">مش مربوط</strong> بمنظومة الفاتورة
          الإلكترونية أو الإيصال الإلكتروني بتاعة مصلحة الضرائب المصرية، ومش بيبعت
          فاتورة للضريبة ولا بيرجّع توقيع أو كود من عندهم. مفيش تكامل مع مصلحة الضرائب
          في النظام دلوقتي، ومش بنقول إن فيه.
        </p>
        <p className="text-sm leading-8 text-muted-foreground">
          لو الكافيه ملزم بالإيصال الإلكتروني، لسه محتاج يحله بالطريقة اللي بيستخدمها
          دلوقتي. بنقول ده صريح لأن ده سؤال أي صاحب كافيه بيسأله قبل ما يدفع.
        </p>
      </section>

      <Faq items={FAQS} />

      <RelatedLinks
        items={[
          { to: "/system", label: "السيستم كله إيه" },
          { to: "/pricing", label: "أسعار CAFE OS" },
          { to: "/calculator", label: "حاسبة تكلفة الكوب" },
          { to: "/partners", label: "شراكة CAFE OS" },
        ]}
      />
    </PageShell>
  );
}
