import { describe, expect, it } from "vitest";
import { PLATFORM_OWNER_CHAT_ID, isPlatformChat, needsPlatformCopy } from "./platform-chat";

describe("the platform owner's chat", () => {
  it("is one fixed chat", () => {
    expect(PLATFORM_OWNER_CHAT_ID).toBe(6284004177);
  });

  it("recognises itself whether the chat id arrives as a number or a string", () => {
    expect(isPlatformChat(6284004177)).toBe(true);
    expect(isPlatformChat("6284004177")).toBe(true);
    expect(isPlatformChat(882207493)).toBe(false);
    expect(isPlatformChat(null)).toBe(false);
    expect(isPlatformChat(undefined)).toBe(false);
  });

  it("sends the platform copy to a cafe that has not linked the platform chat", () => {
    expect(needsPlatformCopy([])).toBe(true);
    expect(needsPlatformCopy([882207493])).toBe(true);
  });

  it("does not send it twice when the cafe already reports to the platform chat", () => {
    expect(needsPlatformCopy([6284004177])).toBe(false);
    // The King: its own owner chat and the platform chat together.
    expect(needsPlatformCopy([882207493, 6284004177])).toBe(false);
    expect(needsPlatformCopy(["882207493", "6284004177"])).toBe(false);
  });
});
