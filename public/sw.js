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

/* Alerts for the owner, and TorchRise alarms. The text comes encrypted from this server and holds no customer data. */
self.addEventListener("push", (event) => {
  let m = {};
  try { m = event.data.json(); } catch { /* an empty message still has to show something */ }
  // A browser message, not a real alarm clock: the phone decides how loud it is. One that arrives late makes no sound.
  const ring = Boolean(m.alarm) && !(m.until && Date.now() > m.until);
  const more = m.tag ? { tag: m.tag, renotify: ring, silent: !ring, requireInteraction: ring, ...(ring ? { vibrate: [600, 300, 600, 300, 600, 300, 600] } : {}), ...(ring && m.answer ? { actions: [{ action: "snooze", title: "Snooze" }, { action: "dismiss", title: "Turn off" }] } : {}) } : {};
  event.waitUntil(self.registration.showNotification(m.title || "Torch Growth", { body: m.body || "Open Torch", icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: m.url, answer: m.answer }, ...more }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  if (data.answer && (event.action === "snooze" || event.action === "dismiss")) {
    // Works on a locked phone. Without a connection Torch cannot know, so the person is told instead of being left to guess.
    event.waitUntil(fetch("/api/public/rise", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: data.answer, do: event.action }) }).then((r) => r.ok).catch(() => false).then((ok) => (ok || event.action === "dismiss" ? undefined : self.registration.showNotification("TorchRise", { body: "Snooze did not work. Open Torch to set it again.", icon: "/icons/icon-192.png", tag: "rise-snooze" }))));
    return;
  }
  const to = String(data.url || "/"), url = to.startsWith("/") && !to.startsWith("//") ? to : "/";
  event.waitUntil(self.clients.openWindow(url));
});
