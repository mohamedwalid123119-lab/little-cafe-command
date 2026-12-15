// Telling the phone in a pocket about its own work.
//
// The app rings while the station's screen is open. This is what reaches the
// barista who stepped away, and it only ever carries the event that belongs to
// the role. Two rules shape the code: the permission is asked when someone
// presses the button, never on load, and an iPhone has to be on the home screen
// before Apple will deliver anything - so it is said plainly instead of failing
// silently.

import { supabase } from "@/integrations/supabase/client";

type Db = {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  from: (table: string) => any;
};

const db = supabase as unknown as Db;

export type PushState = "on" | "off" | "needs-install" | "unsupported" | "denied" | "unavailable";

export type PushOutcome = { ok: boolean; message: string };

let cachedKey: string | null = null;

function supported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isInstalled(): boolean {
  if (typeof window === "undefined") return false;
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches === true;
  return standalone || (navigator as { standalone?: boolean }).standalone === true;
}

function urlBase64ToBuffer(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes.buffer as ArrayBuffer;
}

async function publicKey(): Promise<string> {
  if (cachedKey) return cachedKey;
  const { data, error } = await db.rpc("push_public_key");
  if (error || typeof data !== "string" || !data) throw new Error(error?.message ?? "no key");
  cachedKey = data;
  return data;
}

async function worker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  return existing ?? (await navigator.serviceWorker.ready);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!supported()) return null;
  try {
    const registration = await worker();
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

let senderReady: boolean | null = null;

/**
 * Whether the sender is deployed. A station is not offered a switch that would
 * promise alerts nothing can deliver; the probe answers 405 once the function is
 * there and 404 while it is not.
 */
export async function pushSenderReady(): Promise<boolean> {
  if (senderReady !== null) return senderReady;
  try {
    const base = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, "");
    if (!base) return false;
    const response = await fetch(`${base}/functions/v1/push-notify`, { method: "GET" });
    senderReady = response.status !== 404;
  } catch {
    senderReady = false;
  }
  return senderReady;
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return "unsupported";
  if (!(await pushSenderReady())) return "unavailable";
  if (isIos() && !isInstalled()) return "needs-install";
  if (Notification.permission === "denied") return "denied";
  return (await currentSubscription()) ? "on" : "off";
}

/** Turns this device on for this station. Must run inside a tap. */
export async function enablePush(input: { tenantId: string; station: string }): Promise<PushOutcome> {
  if (!supported()) {
    return { ok: false, message: "المتصفح ده ما بيدعمش تنبيهات الموبايل." };
  }
  if (isIos() && !isInstalled()) {
    return {
      ok: false,
      message:
        "على الآيفون لازم تضيف التطبيق على الشاشة الرئيسية الأول: زرار المشاركة تحت ← «إضافة إلى الشاشة الرئيسية»، وبعدين افتحه من الأيقونة وشغّل التنبيهات.",
    };
  }
  if (Notification.permission === "denied") {
    return { ok: false, message: "التنبيهات مرفوضة من إعدادات المتصفح. افتح إعدادات الموقع في المتصفح وفعّل الإشعارات." };
  }
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, message: "من غير إذن الإشعارات التنبيه مش هيوصل والجهاز مقفول." };
  }
  if (!input.tenantId) return { ok: false, message: "مش لاقي الكافيه على الجهاز ده. اعمل تحديث للصفحة." };

  try {
    const registration = await worker();
    const key = await publicKey();
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBuffer(key) }));
    const raw = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    if (!raw.endpoint || !raw.keys?.p256dh || !raw.keys.auth) {
      return { ok: false, message: "المتصفح رجّع اشتراك ناقص. اقفل التطبيق وافتحه وجرّب تاني." };
    }
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData?.user?.id;
    if (!userId) return { ok: false, message: "لازم تكون مسجل دخول الأول." };

    const { error } = await db.from("push_subscriptions").upsert(
      {
        user_id: userId,
        tenant_id: input.tenantId,
        endpoint: raw.endpoint,
        p256dh: raw.keys.p256dh,
        auth: raw.keys.auth,
        user_agent: typeof navigator === "undefined" ? null : navigator.userAgent.slice(0, 300),
        station: input.station,
        muted: false,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" },
    );
    if (error) return { ok: false, message: `مش قادر أسجّل الجهاز: ${error.message}` };
    return { ok: true, message: "التنبيهات شغالة على الجهاز ده — هتوصل حتى لو الشاشة مقفولة." };
  } catch (error) {
    return { ok: false, message: `تعذر تشغيل التنبيهات: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Turns this device off. The row goes first so a half-done unsubscribe leaves nothing sending. */
export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  try {
    await db.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint);
  } catch {
    // A dead network still lets the browser drop the subscription below.
  }
  await subscription.unsubscribe().catch(() => undefined);
}

/** The station's mute button silences its pushes too, not just its ring. */
export async function syncPushMute(muted: boolean): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  try {
    await db.from("push_subscriptions").update({ muted }).eq("endpoint", subscription.endpoint);
  } catch {
    // Offline: the next press of the button catches up.
  }
}
