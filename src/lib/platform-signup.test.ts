import { describe, expect, it } from "vitest";
import {
  PLATFORM_OWNER_CHAT_ID,
  buildSignupNotificationText,
  signupStamp,
  superAdminTenantUrl,
} from "./platform-signup";

const tenantId = "3f9a1c4e-7b2d-4a51-9c6e-2b8d5f0a1c33";

const notice = {
  tenantId,
  tenantName: "كافيه النخلة",
  ownerEmail: "owner@example.com",
  ownerPhone: "01012345678",
  signedUpAt: "2026-12-17T17:05:00Z",
};

describe("new cafe signup notice", () => {
  it("carries the cafe, the owner's email and phone, and the signup time", () => {
    const text = buildSignupNotificationText(notice);
    expect(text).toContain("كافيه النخلة");
    expect(text).toContain("owner@example.com");
    expect(text).toContain("01012345678");
    expect(text).toContain("19:05");
    expect(text).toContain("القاهرة");
  });

  it("links to that tenant's profile in Super Admin", () => {
    expect(superAdminTenantUrl(tenantId)).toBe(
      "https://cafe-os-control.cafeos.workers.dev/admin?tenant=3f9a1c4e-7b2d-4a51-9c6e-2b8d5f0a1c33",
    );
    expect(buildSignupNotificationText(notice)).toContain(superAdminTenantUrl(tenantId));
  });

  it("says so instead of leaving a gap when the phone or the email is missing", () => {
    const text = buildSignupNotificationText({ ...notice, ownerEmail: null, ownerPhone: "  " });
    expect(text).toContain("إيميل المالك: —");
    expect(text).toContain("الموبايل: —");
  });

  it("stamps the signup in Cairo time, never the server's", () => {
    expect(signupStamp("2026-12-17T17:05:00Z")).toContain("19:05");
    expect(signupStamp("2026-07-01T17:05:00Z")).toContain("20:05");
    expect(signupStamp("not a date")).toBe("—");
  });

  it("always goes to the platform owner's own chat", () => {
    expect(PLATFORM_OWNER_CHAT_ID).toBe(6284004177);
  });
});
