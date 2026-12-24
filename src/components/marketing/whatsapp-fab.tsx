import { useRouterState } from "@tanstack/react-router";

/**
 * The one way to reach a person from any page.
 *
 * Why it exists: a visitor reading a comparison page at 1 AM should not have to
 * hunt for an email address. One fixed button, bottom-right (the expected corner
 * in Arabic RTL too), with the message already written so the first tap opens a
 * conversation rather than an empty chat.
 *
 * Rules:
 * - It never appears on /rate: that page sends to WhatsApp by itself, and two
 *   buttons doing the same thing is what makes a page feel untrustworthy.
 * - It sits above the safe area on a phone, and it is deliberately small and
 *   still: no pulse, no animation, nothing that competes with the content.
 * - The prefilled text is the only thing in the URL; no tracking parameters.
 */
const WHATSAPP_NUMBER = "201060286674";
const WHATSAPP_MESSAGE = "السلام عليكم، عايز أعرف أكتر عن CAFE OS";

export function WhatsAppFab() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname.startsWith("/rate")) return null;

  const href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(WHATSAPP_MESSAGE)}`;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="كلمنا على واتساب"
      title="كلمنا على واتساب"
      className="fixed right-4 z-40 flex size-13 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg ring-1 ring-black/10 transition-colors hover:bg-[#1FB855] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25D366] focus-visible:ring-offset-2"
      style={{
        bottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
        width: "3.25rem",
        height: "3.25rem",
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-7 fill-current">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
        <path d="M20.52 3.449C18.24 1.245 15.24 0 12.045 0 5.463 0 .104 5.334.101 11.892c0 2.096.549 4.14 1.595 5.945L0 24l6.335-1.652a11.9 11.9 0 0 0 5.71 1.447h.006c6.585 0 11.946-5.336 11.949-11.896a11.8 11.8 0 0 0-3.48-8.45zM12.05 21.785h-.005a9.9 9.9 0 0 1-5.031-1.375l-.361-.214-3.741.976 1.005-3.638-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.002-5.45 4.456-9.884 9.94-9.884 2.654 0 5.148 1.034 7.022 2.909a9.83 9.83 0 0 1 2.909 6.994c-.003 5.45-4.457 9.885-9.94 9.885z" />
      </svg>
    </a>
  );
}
