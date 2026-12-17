// The platform owner's notice that a cafe's trial or paid period is about to end.
// Pure functions only: the facts come in, the message text goes out, so this can be
// tested without a network or a bot token.

import { PLATFORM_OWNER_CHAT_ID } from "./platform-chat";
import { signupStamp, superAdminTenantUrl } from "./platform-signup";

export { PLATFORM_OWNER_CHAT_ID };

export type ExpiryNotice = {
  tenantId: string;
  tenantName: string;
  tenantPhone: string | null;
  kind: "trial_ending" | "subscription_ending" | string;
  planName: string | null;
  periodEnd: string;
  daysLeft: number;
};

const filled = (value: string | null | undefined) => {
  const text = (value ?? "").trim();
  return text.length > 0 ? text : "—";
};

function remainingLabel(daysLeft: number): string {
  if (daysLeft <= 0) return "بينتهي النهاردة";
  if (daysLeft === 1) return "باقي يوم";
  if (daysLeft === 2) return "باقي يومين";
  return `باقي ${daysLeft} أيام`;
}

export function buildExpiryNoticeText(notice: ExpiryNotice): string {
  const isTrial = notice.kind === "trial_ending";
  return [
    isTrial ? "⏳ فترة تجريبية قربت تخلص" : "⏳ اشتراك كافيه قرب يخلص",
    "",
    `الكافيه: ${filled(notice.tenantName)}`,
    `النوع: ${isTrial ? "فترة تجريبية" : "اشتراك مدفوع"}`,
    `الباقة: ${filled(notice.planName)}`,
    `ينتهي: ${signupStamp(notice.periodEnd)} (القاهرة) — ${remainingLabel(notice.daysLeft)}`,
    `الموبايل: ${filled(notice.tenantPhone)}`,
    "",
    "الكافيه هيقف لوحده بعد التاريخ ده. جدده من Super Admin:",
    superAdminTenantUrl(notice.tenantId),
  ].join("\n");
}
