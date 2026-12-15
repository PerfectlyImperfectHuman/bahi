/**
 * sw.js — RETIRED. An early version of the app registered this file; it cached
 * everything (including API calls) and could serve stale data. Browsers that
 * still have it installed will fetch this new copy, which removes its caches,
 * unregisters itself and reloads open tabs so the current service worker
 * (sw-firebase-passthrough.js) takes over. Do not delete this file.
 */
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("dukan-manager")).map((k) => caches.delete(k)));
      await self.registration.unregister();
      const clients = await self.clients.matchAll({ type: "window" });
      clients.forEach((c) => c.navigate(c.url));
    })(),
  );
});
