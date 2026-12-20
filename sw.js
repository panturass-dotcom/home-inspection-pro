const CACHE_NAME = "home-inspection-pro-v1";
const ASSETS = ["./", "./index.html", "./styles.css", "./data.js", "./app.js", "./manifest.json"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request).then((res) => res || fetch(e.request)));
});
