import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Coffee } from "lucide-react";

import { ProofBlock } from "./proof-block";
import { WhatsAppFab } from "./whatsapp-fab";
import { BRAND_LEGAL, BRAND_LEGAL_AR, BRAND_SEARCH, BRAND_SEARCH_PHRASE } from "./brand";

export const SITE_ORIGIN = "https://little-cafe-command.cafeos.workers.dev";

/**
 * Shared shell for the public marketing pages (features, cities, articles).
 * The signed-in app and the /auth landing page keep their own layout; these
 * pages exist so a search engine and an AI crawler can read what CAFE OS does
 * before anyone signs in.
 */
export const MARKETING_PAGES = [
  { to: "/cashier", label: "الكاشير والطلبات" },
  { to: "/inventory", label: "المخزون والوصفات والتكلفة" },
  { to: "/staff", label: "الموظفين والشيفتات" },
  { to: "/reports", label: "التقارير والربح الحقيقي" },
  { to: "/branches", label: "الفروع والاشتراكات" },
  { to: "/case-studies", label: "دراسات حالة" },
  { to: "/features", label: "كل المميزات" },
  { to: "/features/cashier", label: "كاشير الكافيه" },
  { to: "/features/inventory", label: "المخزون والتكلفة" },
  { to: "/features/qr-menu", label: "المنيو وQR" },
  { to: "/features/shifts-reports", label: "الورديات والتقارير" },
  { to: "/cafe-management-cairo", label: "كافيهات القاهرة" },
  { to: "/cafe-management-giza", label: "كافيهات الجيزة" },
  { to: "/cafe-management-6-october", label: "كافيهات ٦ أكتوبر" },
  { to: "/blog/best-cafe-management-software-egypt", label: "دليل اختيار النظام" },
  { to: "/blog/anzimat-idarat-al-cafehat-masr", label: "أفضل أنظمة إدارة الكافيهات في مصر" },
  { to: "/system", label: "السيستم" },
  { to: "/how-it-works", label: "إزاي السيستم بيشتغل" },
  { to: "/works-offline", label: "البيع بدون إنترنت" },
  { to: "/start", label: "ابدأ مع CAFE OS" },
  { to: "/help", label: "الدعم والمساعدة" },
  { to: "/pricing", label: "الأسعار" },
  { to: "/compare-foodics", label: "CAFE OS ولا Foodics؟" },
  { to: "/foodics-alternative-shisha", label: "بديل فودكس للكافيهات اللي فيها شيشة" },
  { to: "/compare-loyverse", label: "CAFE OS ولا Loyverse؟" },
  { to: "/compare-dexef", label: "CAFE OS ولا DEXEF؟" },
  { to: "/compare-hyper-design", label: "CAFE OS ولا Hyper Design؟" },
  { to: "/compare-noaat", label: "CAFE OS ولا Noaat؟" },
  { to: "/compare-eco-nizam", label: "CAFE OS ولا Eco Nozom؟" },
  { to: "/compare-tawlety", label: "CAFE OS ولا Tawlety؟" },
  { to: "/works-with", label: "بيشتغل مع إيه" },
  { to: "/calculator", label: "حاسبة تكلفة الكوب" },
  { to: "/partners", label: "شراكة CAFE OS" },
] as const;

export function PageShell({
  eyebrow,
  title,
  intro,
  children,
}: {
  eyebrow: string;
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <main dir="rtl" className="min-h-screen bg-background text-foreground">
      <header className="border-b bg-card/60">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 md:px-8">
          <Link
            to="/auth"
            className="flex shrink-0 items-center gap-2 whitespace-nowrap font-bold text-primary"
          >
            <Coffee className="size-5 shrink-0" />
            CAFE OS
            <span className="hidden text-xs font-medium text-muted-foreground sm:inline">
              {BRAND_SEARCH_PHRASE}
            </span>
          </Link>
          <nav className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <Link to="/features" className="hover:text-primary">
              المميزات
            </Link>
            <Link to="/blog/best-cafe-management-software-egypt" className="hover:text-primary">
              دليل الاختيار
            </Link>
            <Link
              to="/auth"
              className="rounded-full bg-primary px-4 py-2 font-semibold text-primary-foreground hover:opacity-90"
            >
              ابدأ الآن
            </Link>
          </nav>
        </div>
      </header>

      {/* pb-28 on a phone: the fixed WhatsApp button sits 68px off the bottom, so the
          last card on a long page has to end above it or the button covers it. */}
      <article className="mx-auto max-w-3xl px-4 pb-28 pt-10 md:px-8 md:pb-14 md:pt-14">
        <p className="mb-2 text-xs font-semibold tracking-widest text-primary">{eyebrow}</p>
        <h1 className="mb-4 text-3xl font-bold leading-snug md:text-4xl">{title}</h1>
        <p className="mb-8 text-base leading-8 text-muted-foreground">{intro}</p>
        <div className="space-y-8 text-[15px] leading-8">{children}</div>
      </article>

      <ProofBlock />

      <WhatsAppFab />

      <footer className="border-t bg-card">
        {/* pb-24 on a phone so the fixed WhatsApp button never sits on a footer link. */}
        <div className="mx-auto max-w-5xl px-4 pb-24 pr-20 pt-8 md:px-8 sm:pb-8 sm:pr-8">
          <p className="mb-2 text-sm font-semibold">
            <a href="/reviews" className="text-primary underline underline-offset-4">
              آراء الكافيهات اللي بتستخدم CAFE OS
            </a>
          </p>
          <p className="mb-4 text-sm font-semibold">صفحات CAFE OS</p>
          <ul className="mb-6 grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-muted-foreground sm:grid-cols-3">
            {MARKETING_PAGES.map((page) => (
              <li key={page.to}>
                <a href={page.to} className="hover:text-primary">
                  {page.label}
                </a>
              </li>
            ))}
          </ul>
          <p className="border-t pt-5 text-center text-xs leading-7 text-muted-foreground">
            {BRAND_LEGAL_AR}
          </p>
          <p className="pb-5 text-center text-xs leading-7 text-muted-foreground">
            {BRAND_LEGAL} · {BRAND_SEARCH_PHRASE} ·{" "}
            <a
              href="mailto:eaglegroup20001@gmail.com"
              dir="ltr"
              className="font-semibold font-medium underline underline-offset-4 hover:text-primary"
            >
              eaglegroup20001@gmail.com
            </a>{" \u00b7 "}
            <a
              href="tel:+201060286674"
              dir="ltr"
              className="font-semibold font-medium underline underline-offset-4 hover:text-primary"
            >
              0106 028 6674
            </a>
          </p>
        </div>
      </footer>
    </main>
  );
}

/** Small helper so every page renders a consistent, crawlable link block. */
export function RelatedLinks({ items }: { items: { to: string; label: string }[] }) {
  return (
    <nav className="rounded-2xl border bg-card/50 p-5">
      <p className="mb-3 text-sm font-semibold">اقرأ كمان</p>
      <ul className="grid gap-2 text-sm">
        {items.map((item) => (
          <li key={item.to}>
            <a
              href={item.to}
              className="font-medium underline underline-offset-4 hover:text-primary"
            >
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Faq({ items }: { items: { q: string; a: string }[] }) {
  return (
    <section>
      <h2 className="mb-4 text-xl font-bold">أسئلة شائعة</h2>
      <div className="space-y-4">
        {items.map((item) => (
          <div key={item.q} className="rounded-xl border p-4">
            <h3 className="mb-2 text-sm font-semibold">{item.q}</h3>
            <p className="text-sm leading-7 text-muted-foreground">{item.a}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function faqStructuredData(items: { q: string; a: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}

export function breadcrumbStructuredData(name: string, path: string) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: BRAND_SEARCH, item: `${SITE_ORIGIN}/auth` },
      { "@type": "ListItem", position: 2, name, item: `${SITE_ORIGIN}${path}` },
    ],
  };
}
