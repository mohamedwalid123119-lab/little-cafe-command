// The platform owner's notice when a real cafe signs itself up, as words.
// Pure functions only: the tenant's facts come in, the message text goes out, so
// this can be tested without a network or a bot token.

import { PLATFORM_OWNER_CHAT_ID } from "./platform-chat";

/** The chat every platform notice goes to; its one home is ./platform-chat. */
export { PLATFORM_OWNER_CHAT_ID };

/** Where the Super Admin console lives. */
export const SUPER_ADMIN_ORIGIN = "https://cafe-os-control.cafeos.workers.dev";

export type SignupNotification = {
  tenantId: string;
  tenantName: string;
  ownerEmail: string | null;
  ownerPhone: string | null;
  signedUpAt: string;
};

/** One tap from the message to that cafe's profile in Super Admin. */
export function superAdminTenantUrl(tenantId: string): string {
  return `${SUPER_ADMIN_ORIGIN}/admin?tenant=${encodeURIComponent(tenantId)}`;
}

/** The cafe's own clock, read the way the owner reads a report. */
export function signupStamp(iso: string, timeZone = "Africa/Cairo"): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "—";
  const date = new Intl.DateTimeFormat("ar-EG", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
  return `${date} ${time}`;
}

const filled = (value: string | null | undefined) => {
  const text = (value ?? "").trim();
  return text.length > 0 ? text : "—";
};

export function buildSignupNotificationText(notice: SignupNotification): string {
  return [
    "🎉 كافيه جديد سجّل على CAFE OS",
    "",
    `الكافيه: ${filled(notice.tenantName)}`,
    `إيميل المالك: ${filled(notice.ownerEmail)}`,
    `الموبايل: ${filled(notice.ownerPhone)}`,
    `وقت التسجيل: ${signupStamp(notice.signedUpAt)} (القاهرة)`,
    "",
    "افتح الكافيه في Super Admin:",
    superAdminTenantUrl(notice.tenantId),
  ].join("\n");
}
