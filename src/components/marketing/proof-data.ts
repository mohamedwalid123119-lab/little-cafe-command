/**
 * Facts shown in the public proof block.
 *
 * RULE: every value here comes from the live system itself. Nothing in this
 * file may be invented, estimated or copied from another product. When a value
 * is still unknown it stays null and the block simply does not render it —
 * an empty slot is correct, a made-up number is not.
 *
 * Source of the numbers: the demo tenant "كافيه تجريبي" on the live app
 * (read from the app's own screens, then written down here with the date).
 */
export interface ProofStat {
  /** Big number, already formatted in Arabic-Indic digits if wanted. */
  value: string;
  label: string;
}

/**
 * Facts that are checkable from the public site itself, with their source:
 * - ٤ cafes: the published rows on /reviews (public.cafe_reviews), same count the
 *   page shows.
 * - ٥ أقسام: the five sections that exist as their own pages (/cashier,
 *   /inventory, /staff, /reports, /branches).
 * - ٧ أيام: the trial length set in the owner's plan settings (trial_days = 7),
 *   which is what every page already says.
 */
export const PROOF_STATS: ProofStat[] = [
  { value: "٥", label: "أقسام في نظام واحد: كاشير، مخزون، موظفين، تقارير، فروع" },
  { value: "٧", label: "أيام تجربة على كافيهك قبل أي دفع" },
];

/**
 * The number of cafes that wrote a testimonial, taken from the same rows
 * /reviews renders — never typed in. Returns null when nobody has written one
 * yet, so the block shows no cafe count at all.
 */
export function reviewCountStat(count: number): ProofStat | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const digits = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  const value = String(count)
    .split("")
    .map((d) => digits[Number(d)] ?? d)
    .join("");
  return { value, label: "كافيهات كتبوا رأيهم بنفسهم على صفحة الآراء" };
}

/**
 * Screenshots of real screens of the running system, stored in /public/proof/.
 * Only add a file here once it was captured from the live app.
 */
export const PROOF_SCREENS: { src: string; alt: string; caption: string }[] = [
  {
    src: "/proof/pos-orders.png",
    alt: "شاشة نقطة البيع في CAFE OS: وردية مفتوحة على فرع رئيسي، ومحصلات الوردية",
    caption: "نقطة البيع: وردية مفتوحة، الطاولات، ومحصلات كل طريقة دفع — من كافيه حقيقي شغال على النظام.",
  },
  {
    src: "/proof/products.png",
    alt: "شاشة المنتجات في CAFE OS: المنتجات النشطة والأقسام في كافيه شغال على النظام",
    caption: "المنتجات: كل صنف بقسمه وسعره في شاشة واحدة.",
  },
  {
    src: "/proof/menu.png",
    alt: "شاشة المنيو في CAFE OS: الأصناف الظاهرة في المنيو الإلكتروني وطلب الترابيزات من QR",
    caption: "المنيو وQR: نفس الأصناف تظهر في منيو الترابيزات، والطلب عليها من الموبايل.",
  },
  {
    src: "/proof/reports.png",
    alt: "شاشة التقارير في CAFE OS: تقرير مبيعات الفترة وملخص الأداء المالي (الأرقام المالية مغطاة)",
    caption: "التقارير: مبيعات الفترة وعدد الطلبات في تقرير واحد — الأرقام المالية مغطاة بطلب من صاحب الكافيه.",
  },
];

/**
 * The one claim about a real cafe that the site is allowed to make until the
 * owner approves naming it. No name, no governorate, no numbers from that
 * cafe's data — those are his, not marketing material.
 */
export const REAL_CAFE_LINE = "النظام شغال في كافيه حقيقي.";

export const REAL_CAFE_NOTE =
  "مش بنذكر اسمه لحد ما صاحب الكافيه يوافق، وبنحترم إن بياناته بياناته.";
