/**
 * One place for how the product names itself in public copy.
 *
 * Why: "CAFE OS" alone competes with unrelated products that use the same name
 * outside Egypt, so every public appearance pairs the name with the Arabic
 * phrase people actually search for. Keep the pair together in titles,
 * descriptions, social metadata and structured data.
 */
export const BRAND_NAME = "CAFE OS";
export const BRAND_SEARCH_PHRASE = "نظام كافيهات مصر";

/** "CAFE OS | نظام كافيهات مصر" — the pair, ready for titles and og:site_name. */
export const BRAND_SEARCH = `${BRAND_NAME} | ${BRAND_SEARCH_PHRASE}`;

/** Full legal-style line used in footers and the Organization schema. */
export const BRAND_LEGAL = "CAFE OS Egypt by Eagle Group";

/**
 * How Egyptians write the name in Arabic. People search "كوفي أو إس", not
 * "CAFE OS", so the footer and the page intros carry the Arabic form once.
 */
export const BRAND_ARABIC = "كوفي أو إس";
export const BRAND_ARABIC_VARIANTS = ["كوفي او اس", "كافيه أو إس", "كافيه او اس"];
export const BRAND_LEGAL_AR = `${BRAND_NAME} (${BRAND_ARABIC}) — نظام كافيهات مصري من Eagle Group`;

/**
 * Appends the search phrase to a page title that already names the product,
 * without repeating it when the title already carries the phrase.
 */
export function withSearchPhrase(title: string) {
  if (title.includes(BRAND_SEARCH_PHRASE)) return title;
  return `${title} | ${BRAND_SEARCH_PHRASE}`;
}
