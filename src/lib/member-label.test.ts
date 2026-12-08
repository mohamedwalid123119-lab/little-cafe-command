import { describe, expect, it } from "vitest";

import { memberLabel, memberLabelsById, roleLabel } from "./member-label";

describe("memberLabel", () => {
  it("uses the profile name when there is one", () => {
    expect(memberLabel({ role: "cashier", profile: { full_name: "سارة إبراهيم" } })).toBe("سارة إبراهيم");
  });

  it("falls back to the phone when the name is missing", () => {
    expect(memberLabel({ role: "owner", profile: { full_name: null, phone: "+201000000005" } })).toBe("+201000000005");
  });

  it("falls back to the role, not to unknown, when the profile is empty", () => {
    // The live demo owner has a profile row with no name and no phone.
    expect(memberLabel({ role: "owner", profile: { full_name: null, phone: null } })).toBe("المالك");
  });

  it("says unknown only when there is nothing to go on", () => {
    expect(memberLabel(null)).toBe("مستخدم غير معروف");
    expect(memberLabel({ profile: null })).toBe("مستخدم غير معروف");
  });
});

describe("roleLabel", () => {
  it("translates the roles the app assigns", () => {
    expect(roleLabel("owner")).toBe("المالك");
    expect(roleLabel("inventory_manager")).toBe("مسؤول المخزون");
  });

  it("keeps a role it does not know rather than hiding it", () => {
    expect(roleLabel("auditor")).toBe("auditor");
  });
});

describe("memberLabelsById", () => {
  it("maps user ids to labels and skips rows without an id", () => {
    const map = memberLabelsById([
      { user_id: "u1", role: "owner", profile: { full_name: null } },
      { user_id: "u2", role: "barista", profile: { full_name: "سارة إبراهيم" } },
      { role: "cashier" },
    ] as never);
    expect(map.get("u1")).toBe("المالك");
    expect(map.get("u2")).toBe("سارة إبراهيم");
    expect(map.size).toBe(2);
  });
});
