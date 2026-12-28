/* Torch Growth service worker.
 * Privacy rule: never cache pages, API responses, media or anything user-specific.
 * Cached: only public build assets (content-hashed /_next/static/*), icons and a static offline page. */
const VERSION = "tg-v1";
const PRECACHE = ["/offline.html", "/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return; // network only, never cached

  if (req.mode === "navigate") {
    // Network only for pages; if offline, show the static offline page (contains no private data).
    event.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || PRECACHE.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok && res.type === "basic") { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
  }
});

/* Alerts for the owner. The text comes encrypted from this server and holds no customer data. */
self.addEventListener("push", (event) => {
  let m = {};
  try { m = event.data.json(); } catch { /* an empty message still has to show something */ }
  event.waitUntil(self.registration.showNotification(m.title || "Torch Growth", { body: m.body || "Open Torch", icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: m.url } }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const to = String((event.notification.data || {}).url || "/"), url = to.startsWith("/") && !to.startsWith("//") ? to : "/";
  event.waitUntil(self.clients.openWindow(url));
});
