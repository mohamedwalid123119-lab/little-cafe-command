// The webhook secret is derived from the bot token, so the Worker holds exactly one
// secret. Telegram echoes it back in the X-Telegram-Bot-Api-Secret-Token header when
// setWebhook registers it, and the Worker recomputes it from the token it already has.

export async function deriveWebhookSecret(botToken: string): Promise<string> {
  const data = new TextEncoder().encode(botToken);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
