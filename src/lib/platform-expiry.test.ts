import { describe, expect, it } from "vitest";

import { buildExpiryNoticeText } from "./platform-expiry";

describe("expiry notice text", () => {
  it("names the cafe, the plan and the day a trial ends", () => {
    const text = buildExpiryNoticeText({
      tenantId: "11111111-1111-1111-1111-111111111111",
      tenantName: "كافيه النخلة",
      tenantPhone: "+201012345678",
      kind: "trial_ending",
      planName: "شهرية",
      periodEnd: "2026-12-18T21:59:59+00:00",
      daysLeft: 1,
    });
    expect(text).toContain("فترة تجريبية قربت تخلص");
    expect(text).toContain("كافيه النخلة");
    expect(text).toContain("شهرية");
    expect(text).toContain("باقي يوم");
    expect(text).toContain("11111111-1111-1111-1111-111111111111");
  });

  it("says a paid period is ending and falls back to a dash for missing facts", () => {
    const text = buildExpiryNoticeText({
      tenantId: "22222222-2222-2222-2222-222222222222",
      tenantName: "Dahab",
      tenantPhone: null,
      kind: "subscription_ending",
      planName: null,
      periodEnd: "2026-12-19T21:59:59+00:00",
      daysLeft: 0,
    });
    expect(text).toContain("اشتراك كافيه قرب يخلص");
    expect(text).toContain("بينتهي النهاردة");
    expect(text).toContain("الموبايل: —");
  });
});
