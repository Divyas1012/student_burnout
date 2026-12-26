/**
 * sw.js - Service Worker for MindPulse AI Progressive Web App
 * Provides offline caching, resilient asset delivery, and PWA install capabilities.
 */

const CACHE_NAME = "mindpulse-pwa-v39";

const PRECACHE_ASSETS = [
  "/",
  "/manifest.json",
  "/offline.html",
  "/static/css/tokens.css",
  "/static/css/components.css",
  "/static/css/styles.css",
  "/static/js/state.js",
  "/static/js/ui.js",
  "/static/js/ragLlmEngine.js",
  "/static/js/localMlEngine.js",
  "/static/js/localBackend.js",
  "/static/js/api.js",
  "/static/js/charts.js",
  "/static/js/modals.js",
  "/static/js/navigation.js",
  "/static/js/notifications.js",
  "/static/js/assignments.js",
  "/static/js/wellbeingReports.js",
  "/static/js/counselorConnect.js",
  "/static/js/pwa.js",
  "/static/js/auth.js",
  "/static/js/studentDashboard.js",
  "/static/js/counselorDashboard.js",
  "/static/js/app.js",
  "/static/icons/app-icon.png",
  "/static/icons/logo-mark.png",
  "/static/icons/logo-full.png",
  "/static/icons/icon-192.png",
  "/static/icons/icon-512.png",
  "/static/icons/icon-maskable-192.png",
  "/static/icons/icon-maskable-512.png",
  "/static/icons/apple-touch-icon.png",
  "/static/icons/favicon-32.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.warn("[ServiceWorker] Pre-cache warning:", err);
      });
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keyList) => {
      return Promise.all(
        keyList.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (req.method !== "GET" || !url.protocol.startsWith("http") || url.origin !== self.location.origin) {
    return;
  }

  // API calls: Network-first, never cache sensitive authenticated responses
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(req).catch(() => {
        return new Response(
          JSON.stringify({
            detail: "You are currently offline. Reconnect to sync data."
          }),
          {
            status: 503,
            headers: { "Content-Type": "application/json" }
          }
        );
      })
    );
    return;
  }

  // HTML Navigation: Network-first with offline fallback (bypass HTTP cache so new deploys load immediately)
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(new Request(req, { cache: "no-cache" }))
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, responseClone));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedResponse = await caches.match(req);
          if (cachedResponse) return cachedResponse;
          return caches.match("/offline.html");
        })
    );
    return;
  }

  // Static Assets: Network-first with cache fallback (prevents stale JS/CSS mismatches)
  event.respondWith(
    fetch(new Request(req, { cache: "no-cache" }))
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, responseClone));
        }
        return networkResponse;
      })
      .catch(() => caches.match(req))
  );
});
