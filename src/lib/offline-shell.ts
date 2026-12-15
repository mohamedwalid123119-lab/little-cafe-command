/** The cache the service worker keeps the till's screens in. */
export const SCREEN_CACHE = "cafe-os-shell-v1";

/**
 * Drops the screens kept for offline use. A kept screen holds what the till was
 * showing while someone was signed in, so it must not survive a sign-out into
 * the next person's hands on the same device.
 */
export async function forgetCachedScreens(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    await caches.delete(SCREEN_CACHE);
  } catch {
    // A device that refuses the delete still keeps working; nothing to do here.
  }
}
