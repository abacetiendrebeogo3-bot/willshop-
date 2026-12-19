// WillShop : garde l'app disponible même avec une connexion lente.
// La page est toujours chargée en ligne d'abord ; la copie sert seulement si le réseau ne répond pas.
const CACHE = "willshop-v155";
const SHELL = ["./", "index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/logo-240.png", "icons/favicon-32.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("willshop-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/academie/") || u.pathname.startsWith("/api/")) return; // les données du Sheet ne sont jamais mises en cache
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then(r => r || caches.match("index.html"))));
});
// Alertes sonores (16/12) : le Sheet envoie une notification (api/push.js), le téléphone sonne même app fermée.
self.addEventListener("push", e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "WillShop", {
    body: d.body || "", tag: d.tag || "ws", renotify: true, requireInteraction: true,
    icon: "icons/icon-192.png", badge: "icons/favicon-32.png", vibrate: [400, 150, 400, 150, 400], data: { url: d.url || "/", tag: d.tag || "ws" },
    actions: d.fait ? [{ action: "fait", title: "✅ C'est fait" }, { action: "ouvrir", title: "Ouvrir l'app" }] : [] }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const dt = e.notification.data || {};
  const url = e.action === "fait" ? "/?fait=" + encodeURIComponent(dt.tag || "") : (dt.url || "/"); // « C'est fait » : l'app le dit au Sheet, l'alerte s'arrête
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    if (!url.startsWith("/")) return clients.openWindow(url); // lien WhatsApp prêt (wshop-r)
    const w = ws.find(c => c.url.startsWith(self.location.origin));
    if (w && url !== "/") return w.navigate(url).then(x => (x || w).focus()).catch(() => clients.openWindow(url));
    if (w) return w.focus();
    return clients.openWindow(url);
  }));
});
