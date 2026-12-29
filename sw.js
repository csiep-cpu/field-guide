// Makes field guide installable and usable with a weak signal.
// App files: network-first (updates show up). Map tiles & fonts: cache-first.
// Never caches calls to Claude or the place-search service.
const VERSION = "fg-v5";
const SHELL = ["./", "index.html", "app.js", "manifest.webmanifest", "icons/logo.png", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== "fg-assets").map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (/anthropic\.com|photon\.komoot\.io/.test(url.host)) return;
  if (url.origin === location.origin) {
    e.respondWith(fetch(req, { cache: "no-cache" }).then(res => { const c = res.clone(); caches.open(VERSION).then(x => x.put(req, c)); return res; })
      .catch(() => caches.match(req).then(r => r || caches.match("index.html"))));
  } else if (/openfreemap|fonts\.(googleapis|gstatic)|unpkg\.com/.test(url.host)) {
    e.respondWith(caches.open("fg-assets").then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok && !/\.json$/.test(url.pathname)) c.put(req, res.clone());
      return res;
    }))));
  }
});
