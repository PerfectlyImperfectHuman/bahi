/**
 * sw-firebase-passthrough.js — Bahi service worker (web/PWA only; never
 * registered inside the Android app).
 *
 *  • Never touches cross-origin traffic (Firebase, Google APIs, WhatsApp):
 *    those requests are not intercepted at all. Exception: Google Fonts, which
 *    are cached so Urdu text renders offline.
 *  • Pre-caches EVERY file of the current build (list written by the build to
 *    /sw-precache.json), so all screens — including lazily loaded ones like
 *    Reports — work offline after the first visit.
 *  • Navigations: network first (always fresh after a deploy), falling back to
 *    the cached app shell when offline. Any route (/customers/123) works.
 *  • Hashed build assets (/assets/*) are immutable: cache first.
 *  • Old build files are removed when a new build list is fetched.
 */

const CACHE = "bahi-app-v2";
const FONT_CACHE = "bahi-fonts-v1";
const SHELL = ["/", "/index.html", "/manifest.json", "/favicon.svg", "/icon-192.png", "/icon-512.png"];
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

let lastRefresh = 0;

/** Fetch the build's file list and cache whatever is missing; drop stale assets. */
async function refreshPrecache(force = false) {
  if (!force && Date.now() - lastRefresh < 60 * 60 * 1000) return;
  lastRefresh = Date.now();
  try {
    const res = await fetch("/sw-precache.json", { cache: "no-store" });
    if (!res.ok) return;
    const { files } = await res.json();
    const wanted = new Set(files.map((f) => new URL("/" + f.replace(/^\//, ""), self.location.origin).href));
    const cache = await caches.open(CACHE);
    for (const url of wanted) {
      if (!(await cache.match(url))) {
        try {
          await cache.add(url);
        } catch {
          /* retry on next refresh */
        }
      }
    }
    // Remove hashed assets from older builds.
    for (const req of await cache.keys()) {
      if (new URL(req.url).pathname.startsWith("/assets/") && !wanted.has(req.url)) await cache.delete(req);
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

async function networkFirstNavigation(request) {
  try {
    const res = await fetch(request);
    if (res.ok) {
      const cache = await caches.open(CACHE);
      await cache.put("/index.html", res.clone());
    }
    return res;
  } catch {
    const cache = await caches.open(CACHE);
    return (
      (await cache.match("/index.html")) ||
      (await cache.match("/")) ||
      new Response("Offline — open Bahi once while online.", { status: 503, headers: { "Content-Type": "text/plain" } })
    );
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

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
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
