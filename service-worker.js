const CACHE_NAME = "recitation-central-qr-chits-v11-five-point-chits";
const APP_SHELL = [
  "./",
  "./index.html",
  "./student.html",
  "./firebase-index.html",
  "./scanner-firebase.html",
  "./watch-scanner.html",
  "./view-firebase.html",
  "./admin-firebase.html",
  "./term-utils.js",
  "./qr-admin.js",
  "./qr-firestore.js",
  "./qr-admin.css",
  "./qr-print.js",
  "./vendor/jspdf.umd.min.js",
  "./vendor/qrcode.js",
  "./firebase-config.js",
  "./manifest.json",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => null)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET" || /\/redeem(?:\.html|\.js|\.css)?$/.test(url.pathname)) {
    return;
  }

  if (
    url.hostname === "script.google.com" ||
    url.hostname === "script.googleusercontent.com" ||
    url.hostname.endsWith(".google.com") ||
    url.hostname.endsWith(".googleusercontent.com")
  ) {
    event.respondWith(fetch(request));
    return;
  }

  if (url.origin !== self.location.origin) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
    return;
  }

  event.respondWith(
    fetch(request).then(response => {
      if(response.ok) {
        const copy=response.clone();
        caches.open(CACHE_NAME).then(cache=>cache.put(request,copy));
      }
      return response;
    }).catch(async () => {
      const cached=await caches.match(request);
      if(cached)return cached;
      if(request.mode==="navigate")return new Response("Offline. Please reconnect and reload.",{status:503});
      return Response.error();
    })
  );
});
