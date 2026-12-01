const CACHE = "vdvoem-v2";
const FILES = ["./", "index.html", "style.css", "app.js", "widget.js", "manifest.webmanifest", "icon-180.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// сначала сеть, без интернета — сохранённая копия
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request))
  );
});
self.addEventListener("push", (e) => {
  let m = { title: "вдвоём", body: "Есть новости" };
  try { m = e.data.json(); } catch { /* показываем запасной текст */ }
  e.waitUntil(Promise.all([
    self.registration.showNotification(m.title, { body: m.body, icon: "icon-180.png" }),
    self.clients.matchAll().then((list) => list.forEach((c) => c.postMessage("sync"))),
  ]));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow("./"))));
});
