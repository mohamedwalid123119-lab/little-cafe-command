import { describe, expect, it } from "vitest";
import { currentShift, type OfflineShift } from "./offline-shifts";

function shift(overrides: Partial<OfflineShift> = {}): OfflineShift {
  return {
    id: "shift-1",
    tenantId: "tenant-1",
    branchId: "branch-1",
    deviceId: "device-1",
    openedAt: "2026-12-13T18:00:00.000Z",
    openingBalance: 500,
    serverSessionId: null,
    openedOnDevice: true,
    closedAt: null,
    closingBalance: null,
    closeNotes: null,
    state: "open",
    error: null,
    attempts: 0,
    updatedAt: "2026-12-13T18:00:00.000Z",
    ...overrides,
  };
}

describe("currentShift", () => {
  it("takes the newest shift that is still open", () => {
    const older = shift({ id: "old", openedAt: "2026-12-13T08:00:00.000Z" });
    const newer = shift({ id: "new", openedAt: "2026-12-13T18:00:00.000Z" });
    expect(currentShift([older, newer])?.id).toBe("new");
  });

  it("keeps a shift that is waiting to close as the shift the till is on", () => {
    const closing = shift({
      id: "closing",
      state: "closing",
      closedAt: "2026-12-13T22:00:00.000Z",
    });
    expect(currentShift([closing])?.id).toBe("closing");
  });

  it("ignores closed and refused shifts", () => {
    const closed = shift({ id: "closed", state: "closed" });
    const refused = shift({ id: "refused", state: "refused" });
    expect(currentShift([closed, refused])).toBeNull();
  });

  it("has no shift when the device has none", () => {
    expect(currentShift([])).toBeNull();
  });
});
