/**
 * sw-firebase-passthrough.js — Munshi service worker (web/PWA only; never
 * registered inside the Android app).
 *
 *  • Never touches cross-origin traffic (Firebase, Google APIs, WhatsApp):
 *    those requests are not intercepted at all. Exception: Google Fonts, which
 *    are cached so Urdu text renders offline.
 *  • Pre-caches EVERY file of the current build (list written by the build to
 *    /sw-precache.json), so all screens — including lazily loaded ones like
 *    Reports — work offline after the first visit.
 *  • Navigations: the saved app shell opens at once (no waiting on a weak
 *    connection); the network copy is fetched in the background and, if it is
 *    a new version, open tabs are told so the app can offer "Reload".
 *    Only real HTML pages (not redirects or errors) are cached as the shell.
 *    Any route (/customers/123) works.
 *  • Hashed build assets (/assets/*) are immutable: cache first.
 *  • Files of the build before the current one are kept, so a tab still
 *    running the old version can load its screens; older ones are removed.
 *  • The barcode reader's WebAssembly (~1 MB) is not pre-cached: it is cached
 *    the first time the scanner needs it (most phones use the built-in reader).
 */

const CACHE = "bahi-app-v3";
const PREV_LIST = "/__bahi-prev-build.json";
const FONT_CACHE = "bahi-fonts-v1";
const STATIC_PAGES = /^\/(privacy|delete-account)(\.html)?\/?$|^\/legal\.css$/;
const SHELL = ["/", "/index.html", "/manifest.json", "/favicon.svg", "/icon-192.png", "/icon-512.png"];
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];
/** How long a navigation waits for the network before using the cached shell. */
const NAV_TIMEOUT_MS = 3500;

let lastRefresh = 0;

/** Fetch the build's file list and cache whatever is missing; drop stale assets. */
async function refreshPrecache(force = false) {
  if (!force && Date.now() - lastRefresh < 60 * 60 * 1000) return;
  lastRefresh = Date.now();
  try {
    const res = await fetch("/sw-precache.json", { cache: "no-store" });
    if (!res.ok) return;
    const { files } = await res.json();
    const toUrl = (f) => new URL("/" + f.replace(/^\//, ""), self.location.origin).href;
    // Fonts and the scanner's WebAssembly are cached on first use instead:
    // an English-only shop never needs the Urdu font.
    const lazyFile = (f) => /\.(wasm|woff2?)$/.test(f);
    const wanted = new Set(files.filter((f) => !lazyFile(f)).map(toUrl));
    const cache = await caches.open(CACHE);
    // Remember this build's list; the one before it stays protected below.
    const prevRes = await cache.match(PREV_LIST);
    const prev = prevRes ? await prevRes.json() : { current: [], previous: [] };
    const currentList = [...wanted];
    const sameBuild = prev.current.length === currentList.length && prev.current.every((u) => wanted.has(u));
    const record = sameBuild ? prev : { current: currentList, previous: prev.current };
    await cache.put(PREV_LIST, new Response(JSON.stringify(record), { headers: { "Content-Type": "application/json" } }));
    const keep = new Set([...record.current, ...record.previous]);
    for (const url of wanted) {
      if (!(await cache.match(url))) {
        try {
          await cache.add(url);
        } catch {
          /* retry on next refresh */
        }
      }
    }
    // Remove hashed assets from builds older than the previous one (the scanner's
    // .wasm is kept while it is still part of the current build).
    const wasm = new Set(files.filter(lazyFile).map(toUrl));
    for (const req of await cache.keys()) {
      if (new URL(req.url).pathname.startsWith("/assets/") && !keep.has(req.url) && !wasm.has(req.url)) await cache.delete(req);
    }
  } catch {
    /* offline — try again later */
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => refreshPrecache(true))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== FONT_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Only a real, successful HTML page may become the offline app shell. */
function isCacheableShell(res) {
  return (
    res.ok &&
    res.type === "basic" &&
    !res.redirected &&
    (res.headers.get("Content-Type") || "").includes("text/html")
  );
}

async function cachedShell() {
  const cache = await caches.open(CACHE);
  return (await cache.match("/index.html")) || (await cache.match("/"));
}

/** Tell open tabs a new version was downloaded (the app shows "Reload"). */
async function announceUpdate() {
  const clients = await self.clients.matchAll({ type: "window" });
  clients.forEach((c) => c.postMessage({ type: "bahi-update-ready" }));
}

/**
 * The saved shell opens instantly; the network copy refreshes it in the
 * background. With no saved shell yet (first visit) the network is used,
 * with a timeout so a weak connection can't hang the first open forever.
 */
async function shellFirstNavigation(event) {
  const saved = await cachedShell();
  // Read the saved copy now: once it is handed to the page its body is used up.
  const savedText = saved ? saved.clone().text() : Promise.resolve(null);
  const network = fetch(event.request).then(async (res) => {
    if (isCacheableShell(res)) {
      const cache = await caches.open(CACHE);
      const before = await savedText;
      const after = await res.clone().text();
      await cache.put("/index.html", res.clone());
      if (before !== null && before !== after) {
        await refreshPrecache(true); // fetch the new screens before offering Reload
        await announceUpdate();
      }
    }
    return res;
  });
  event.waitUntil(network.catch(() => {}));
  if (saved) return saved;

  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NAV_TIMEOUT_MS * 3));
  try {
    const first = await Promise.race([network, timeout]);
    return first || (await network);
  } catch {
    return new Response("Offline — open Munshi once while online.", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok || res.type === "opaque") await cache.put(request, res.clone());
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res.ok && res.type === "basic") await cache.put(request, res.clone());
    return res;
  } catch {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw new Error("offline");
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return; // let the browser handle it
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    if (FONT_HOSTS.includes(url.hostname)) event.respondWith(cacheFirst(request, FONT_CACHE));
    return; // Firebase & everything else: not intercepted
  }

  // The privacy policy and account-deletion pages are plain pages, not the
  // app: never answer them with the app, and never save them as the app.
  if (STATIC_PAGES.test(url.pathname)) return;
  if (request.mode === "navigate") {
    event.respondWith(shellFirstNavigation(event));
    event.waitUntil(refreshPrecache());
    return;
  }
  if (url.pathname === "/sw-precache.json") return;
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request, CACHE));
    return;
  }
  event.respondWith(networkFirst(request));
});
