// Web Push, without a dependency.
//
// The VAPID token is an ES256 JWT over the push service's origin, and the payload
// is one aes128gcm record. Both are a few lines of WebCrypto, which the worker
// already has. This runs only on the server: the keys it is given come from the
// database, and nothing here is ever shipped to a browser.

const encoder = new TextEncoder();

/** Bytes backed by a plain ArrayBuffer, which is what WebCrypto takes. */
type Bytes = Uint8Array<ArrayBuffer>;

export type PushDevice = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type Vapid = {
  public_key: string;
  private_key: string;
  subject: string;
};

export type PushMessage = {
  title: string;
  body: string;
  url: string;
  tag: string;
  kind: string;
};

function b64uToBytes(value: string): Bytes {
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

function concat(...parts: Bytes[]): Bytes {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function signingKey(vapid: Vapid): Promise<CryptoKey> {
  const pub = b64uToBytes(vapid.public_key);
  return await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      d: bytesToB64u(b64uToBytes(vapid.private_key)),
      x: bytesToB64u(pub.slice(1, 33)),
      y: bytesToB64u(pub.slice(33, 65)),
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

/** The Authorization header a push service checks: a JWT signed for its origin. */
async function authorization(endpoint: string, key: CryptoKey, vapid: Vapid): Promise<string> {
  const header = bytesToB64u(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64u(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: vapid.subject,
      }),
    ),
  );
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(`${header}.${claims}`),
  );
  return `vapid t=${header}.${claims}.${bytesToB64u(new Uint8Array(signature))}, k=${vapid.public_key}`;
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

/** One aes128gcm record: the payload the browser hands to the service worker. */
async function encrypt(plain: Bytes, p256dh: Bytes, auth: Bytes): Promise<Bytes> {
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
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, tagLength: 128 },
      aes,
      concat(plain, new Uint8Array([2])),
    ),
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  return concat(salt, recordSize, new Uint8Array([localPublic.length]), localPublic, body);
}

export async function sendToDevice(
  device: PushDevice,
  message: PushMessage,
  key: CryptoKey,
  vapid: Vapid,
): Promise<{ status: number; gone: boolean }> {
  const body = await encrypt(
    encoder.encode(JSON.stringify(message)),
    b64uToBytes(device.p256dh),
    b64uToBytes(device.auth),
  );
  const response = await fetch(device.endpoint, {
    method: "POST",
    headers: {
      Authorization: await authorization(device.endpoint, key, vapid),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "900",
      Urgency: "high",
    },
    body,
  });
  return { status: response.status, gone: response.status === 404 || response.status === 410 };
}

export async function signingKeyFor(vapid: Vapid): Promise<CryptoKey> {
  return await signingKey(vapid);
}
