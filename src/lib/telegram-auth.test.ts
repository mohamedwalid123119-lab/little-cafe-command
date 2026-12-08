import { describe, expect, it } from "vitest";
import { deriveWebhookSecret } from "./telegram-auth";

describe("telegram webhook secret", () => {
  it("is a stable 64-character hex digest of the token", async () => {
    const secret = await deriveWebhookSecret("123456789:AAexample");
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(secret).toBe(await deriveWebhookSecret("123456789:AAexample"));
  });

  it("changes when the token changes", async () => {
    const a = await deriveWebhookSecret("123456789:AAone");
    const b = await deriveWebhookSecret("123456789:AAtwo");
    expect(a).not.toBe(b);
  });
});
