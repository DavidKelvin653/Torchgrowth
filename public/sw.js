/* Torch Growth service worker.
 * Privacy rule: never cache pages, API responses, media or anything user-specific.
 * Cached: only public build assets (content-hashed /_next/static/*), icons and a static offline page. */
const VERSION = "tg-v2";
const PRECACHE = ["/offline.html", "/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

let held = null;
self.addEventListener("message", (event) => {
  if (event.data !== "torch:shared" || !event.ports[0]) return;
  event.ports[0].postMessage(held && Date.now() - held.at < 300000 ? { text: held.text, image: held.image } : null); held = null;
});

self.addEventListener("fetch", (event) => {
  const req = event.request, url = new URL(req.url);
  if (req.method === "POST" && url.origin === self.location.origin && url.pathname === "/share-in") {
    // Something shared from another app. It stays in this phone's memory until the page shows it, and goes to no server.
    event.respondWith(req.formData().then((f) => { const s = (k) => String(f.get(k) || "").slice(0, 8000), file = f.get("image"); held = { at: Date.now(), text: [s("title"), s("text"), s("url")].filter((x, i, a) => x && !a.slice(0, i).some((y) => y.includes(x))).join("\n\n"), image: file && file.size ? file : null }; }).catch(() => undefined).then(() => Response.redirect("/share?in=1", 303)));
    return;
  }
  if (req.method !== "GET") return;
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
