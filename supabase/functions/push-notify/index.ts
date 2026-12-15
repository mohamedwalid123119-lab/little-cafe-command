// One sender for the whole app: takes an event the database queued, and wakes
// only the phones of the people whose work it is.
//
// Web Push without a dependency: the VAPID token is an ES256 JWT over the
// endpoint's origin, and the payload is one aes128gcm record. Both are a few
// lines of WebCrypto, and doing it here keeps the function's only import the
// Supabase client.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const encoder = new TextEncoder();

type PushConfig = {
  public_key: string;
  private_key: string;
  subject: string;
  shared_secret: string;
};

type Subscription = {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function b64uToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

function bytesToB64u(bytes: Uint8Array): string {
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function sameSecret(left: string, right: string): boolean {
  if (!left || !right || left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return diff === 0;
}

async function vapidKey(config: PushConfig): Promise<CryptoKey> {
  const pub = b64uToBytes(config.public_key);
  return await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      d: bytesToB64u(b64uToBytes(config.private_key)),
      x: bytesToB64u(pub.slice(1, 33)),
      y: bytesToB64u(pub.slice(33, 65)),
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

/** The Authorization header a push service checks: a signed JWT for its origin. */
async function authorization(endpoint: string, key: CryptoKey, config: PushConfig): Promise<string> {
  const header = bytesToB64u(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64u(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: config.subject,
      }),
    ),
  );
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(`${header}.${claims}`),
  );
  return `vapid t=${header}.${claims}.${bytesToB64u(new Uint8Array(signature))}, k=${config.public_key}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

/** One aes128gcm record: the payload the browser hands to the service worker. */
async function encrypt(plain: Uint8Array, p256dh: Uint8Array, auth: Uint8Array): Promise<Uint8Array> {
  const device = await crypto.subtle.importKey("raw", p256dh, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const localPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: device }, local.privateKey, 256),
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const authInfo = concat(encoder.encode("WebPush: info"), new Uint8Array([0]), p256dh, localPublic);
  const prk = await hkdf(auth, shared, authInfo, 32);
  const cek = await hkdf(salt, prk, concat(encoder.encode("Content-Encoding: aes128gcm"), new Uint8Array([0])), 16);
  const nonce = await hkdf(salt, prk, concat(encoder.encode("Content-Encoding: nonce"), new Uint8Array([0])), 12);

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // 0x02 marks the last record, which is what tells the browser the body ends here.
  const body = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aes, concat(plain, new Uint8Array([2]))),
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  return concat(salt, recordSize, new Uint8Array([localPublic.length]), localPublic, body);
}

async function sendOne(subscription: Subscription, message: unknown, key: CryptoKey, config: PushConfig) {
  const plain = encoder.encode(JSON.stringify(message));
  const body = await encrypt(plain, b64uToBytes(subscription.p256dh), b64uToBytes(subscription.auth));
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: await authorization(subscription.endpoint, key, config),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "900",
      Urgency: "high",
    },
    body,
  });
  return { status: response.status, gone: response.status === 404 || response.status === 410 };
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } },
  );

  const { data: config, error: configError } = await admin
    .from("push_config")
    .select("public_key, private_key, subject, shared_secret")
    .maybeSingle<PushConfig>();
  if (configError || !config) return json({ error: "not configured" }, 500);
  if (!sameSecret(request.headers.get("x-push-secret") ?? "", config.shared_secret)) {
    return json({ error: "forbidden" }, 403);
  }

  const event = await request.json().catch(() => null) as
    | { kind?: string; tenant?: string; roles?: string[]; title?: string; body?: string; url?: string; tag?: string }
    | null;
  if (!event?.tenant || !Array.isArray(event.roles) || !event.roles.length) {
    return json({ error: "bad event" }, 400);
  }

  const { data: members } = await admin
    .from("memberships")
    .select("user_id")
    .eq("tenant_id", event.tenant)
    .eq("is_active", true)
    .is("deleted_at", null)
    .in("role", event.roles);
  const users = [...new Set((members ?? []).map((row: { user_id: string }) => row.user_id))];
  if (!users.length) return json({ sent: 0, skipped: "no members in those roles" });

  const { data: subscriptions } = await admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .eq("tenant_id", event.tenant)
    .eq("muted", false)
    .in("user_id", users);
  if (!subscriptions?.length) return json({ sent: 0, skipped: "no devices subscribed" });

  const key = await vapidKey(config);
  const message = {
    title: event.title ?? "Cafe OS",
    body: event.body ?? "",
    url: event.url ?? "/app",
    tag: event.tag ?? event.kind ?? "cafe-os",
    kind: event.kind ?? "generic",
  };

  let sent = 0;
  const dead: string[] = [];
  const failed: Array<{ status: number }> = [];
  await Promise.all(
    (subscriptions as Subscription[]).map(async (subscription) => {
      try {
        const result = await sendOne(subscription, message, key, config);
        if (result.gone) dead.push(subscription.id);
        else if (result.status >= 200 && result.status < 300) sent += 1;
        else failed.push({ status: result.status });
      } catch (error) {
        failed.push({ status: 0 });
        console.error("push failed", subscription.id, String(error));
      }
    }),
  );

  if (dead.length) await admin.from("push_subscriptions").delete().in("id", dead);
  if (failed.length) console.error("push failures", JSON.stringify(failed));
  return json({ sent, removed: dead.length, failed: failed.length });
});
