/**
 * One Organization node for the public site.
 *
 * Why it lives here: the same organisation facts (phone, email, social
 * profiles) have to be identical on every marketing page, so they are defined
 * once and injected from the root document. Two places that drift are worse
 * than one place that is slightly incomplete.
 *
 * Only facts the owner gave us go in here. Anything unknown stays out.
 */
export const ORG_ORIGIN = "https://little-cafe-command.cafeos.workers.dev";

/** Official contact details, exactly as the owner publishes them. */
export const ORG_PHONE = "+201060286674";
export const ORG_EMAIL = "eaglegroup20001@gmail.com";

/** Public profiles that are actually ours. */
export const ORG_SAME_AS = [
  "https://www.facebook.com/cafe.os.eg",
  "https://www.instagram.com/cafe.os.eg",
  "https://www.tiktok.com/@cafe.os",
  "https://dev.to/cafeos",
  "https://alternativeto.net/software/cafe-os/",
];

export const ORGANIZATION_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${ORG_ORIGIN}/#organization`,
  name: "CAFE OS",
  alternateName: [
    "نظام كافيهات مصر",
    "كوفي أو إس",
    "كافيه أو إس",
    "Cafe OS Egypt",
    "CAFE OS Egypt by Eagle Group",
  ],
  url: ORG_ORIGIN,
  logo: `${ORG_ORIGIN}/icons/cafe-os.svg`,
  parentOrganization: { "@type": "Organization", name: "Eagle Group" },
  description:
    "CAFE OS — نظام تشغيل الكافيهات في مصر، من تطوير شركة Eagle Group. من الوصفة للتكلفة، من المخزون للأرباح.",
  areaServed: { "@type": "Country", name: "Egypt" },
  telephone: ORG_PHONE,
  email: ORG_EMAIL,
  sameAs: ORG_SAME_AS,
  contactPoint: [
    {
      "@type": "ContactPoint",
      telephone: ORG_PHONE,
      contactType: "customer service",
      areaServed: "EG",
      availableLanguage: ["ar", "en"],
    },
    {
      "@type": "ContactPoint",
      telephone: ORG_PHONE,
      contactType: "sales",
      areaServed: "EG",
      availableLanguage: ["ar", "en"],
    },
  ],
};
