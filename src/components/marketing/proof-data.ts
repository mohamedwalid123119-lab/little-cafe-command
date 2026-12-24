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

/** Menu items currently on the demo tenant's menu. */
export const PROOF_STATS: ProofStat[] = [];

/**
 * Screenshots of real screens of the running system, stored in /public/proof/.
 * Only add a file here once it was captured from the live app.
 */
export const PROOF_SCREENS: { src: string; alt: string; caption: string }[] = [];

/**
 * The one claim about a real cafe that the site is allowed to make until the
 * owner approves naming it. Location is the cafe's governorate; never add a
 * name, a logo or a quote without that approval.
 */
export const REAL_CAFE_LINE = "النظام شغال في كافيه حقيقي في الجيزة.";

export const REAL_CAFE_NOTE =
  "مش بنذكر اسمه لحد ما صاحب الكافيه يوافق، وبنحترم إن بياناته بياناته.";
