const CACHE_NAME = "cafe-os-static-v1";
const SCREEN_CACHE = "cafe-os-shell-v1";
const OFFLINE_URL = "/offline.html";
const PRECACHE_URLS = [OFFLINE_URL, "/icons/cafe-os.svg", "/manifest.webmanifest"];
// How many screens the till keeps. One entry per route the cashier opened, and
// the oldest goes first, so a week of use cannot fill the device.
const SCREEN_LIMIT = 40;
// The screen an offline till falls back to when the one it asked for was never
// opened: the till itself, which is what a cashier coming back to a dead device
// is looking for.
const TILL_PATH = "/app/pos";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME && key !== SCREEN_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// A screen is kept under its path, not its full URL, so the same screen opened
// with a different query string still finds the copy it kept before.
function screenKey(pathname) {
  return new URL(pathname, self.location.origin).toString();
}

function cacheableScreen(url, response) {
  if (!response || !response.ok) return false;
  // Judge the page that actually answered, so a signed-out bounce to the sign-in
  // page is never kept as the screen the till reopens with.
  const finalUrl = new URL(response.url || url.toString());
  if (finalUrl.origin !== self.location.origin) return false;
  if (finalUrl.pathname === OFFLINE_URL) return false;
  if (finalUrl.pathname === "/auth" || finalUrl.pathname.startsWith("/auth/")) return false;
  return true;
}

/**
 * Keeps a copy of the screen. The copy has to be taken before the page is handed
 * the response: once it starts reading the body, cloning it throws.
 */
function rememberScreen(request, response) {
  const key = screenKey(new URL(request.url).pathname);
  const copy = response.clone();
  return (async () => {
    const cache = await caches.open(SCREEN_CACHE);
    await cache.put(key, copy);
    const keys = await cache.keys();
    const overflow = keys.length - SCREEN_LIMIT;
    for (let index = 0; index < overflow; index += 1) {
      await cache.delete(keys[index]);
    }
  })();
}

async function cachedScreen(request) {
  const cache = await caches.open(SCREEN_CACHE);
  const asked = await cache.match(screenKey(new URL(request.url).pathname));
  if (asked) return asked;
  // The till is what a cashier coming back to a dead device needs; after that,
  // any screen at all beats the "no connection" page.
  const till = await cache.match(screenKey(TILL_PATH));
  if (till) return till;
  const keys = await cache.keys();
  if (keys.length) return (await cache.match(keys[keys.length - 1])) || null;
  return null;
}

async function offlineAnswer() {
  const offline = await caches.match(OFFLINE_URL);
  return offline || new Response("لا يوجد اتصال بالإنترنت.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache authenticated HTML, Supabase data, auth, or function responses.
  if (
    url.pathname.startsWith("/rest/v1/") ||
    url.pathname.startsWith("/auth/v1/") ||
    url.pathname.startsWith("/functions/v1/") ||
    url.pathname.startsWith("/_server/") ||
    url.pathname.startsWith("/api/")
  ) return;

  const isDocument = request.mode === "navigate" || request.destination === "document";

  if (isDocument) {
    // The screen the till was on is kept so the same screen can open with no
    // connection: the app then runs on the sales, shifts and stock snapshots the
    // device already holds. The network still wins whenever it answers.
    let release;
    const keeping = new Promise((resolve) => { release = resolve; });
    event.waitUntil(keeping);
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (cacheableScreen(url, response)) {
            release(rememberScreen(request, response).catch(() => undefined));
          } else {
            release();
          }
          return response;
        } catch {
          release();
          const kept = await cachedScreen(request).catch(() => null);
          return kept || (await offlineAnswer());
        }
      })().catch(() => offlineAnswer())
    );
    return;
  }

  if (/\.(?:js|css|svg|woff2|png|webmanifest)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});
