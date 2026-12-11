/**
 * Service Worker for Index Options Matrix (NIFTY 50, BANK NIFTY & SENSEX) PWA
 * Optimized for Cloudflare Pages static hosting + Fyers V3 live market APIs.
 *
 * Caching & Bypass Strategy:
 * 1. Non-HTTP(S) schemes (chrome-extension://, data:, blob:) -> Ignored
 * 2. Live Market APIs (Fyers V3, NSE, BSE, localhost)        -> Network-Only (never cached)
 * 3. Cloudflare internal & serverless paths (/cdn-cgi/, /api/, /functions/) -> Network-Only
 * 4. App Shell (index.html, manifest.json)                   -> Network-First (cache: "no-cache") with offline fallback
 * 5. External CDN Assets (Google Fonts, Tailwind CDN)        -> Stale-While-Revalidate
 */
const CACHE_NAME = "index-options-matrix-pwa-v1";
const APP_SHELL_URLS = [
  "./",
  "./index.html",
  "./manifest.json"
];

// Live market data hosts & local dev hosts that must never be cached
const NETWORK_ONLY_HOSTS = [
  "fyers.in",
  "nseindia.com",
  "nseindia.in",
  "bseindia.com",
  "127.0.0.1",
  "localhost"
];

// Same-origin Cloudflare Pages Functions / internal paths to bypass completely
const NETWORK_ONLY_PATH_PREFIXES = [
  "/cdn-cgi/",
  "/api/",
  "/functions/",
  "/.netlify/functions/"
];

function isNetworkOnlyUrl(url) {
  if (
    NETWORK_ONLY_HOSTS.some(
      (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
    )
  ) {
    return true;
  }
  if (
    url.origin === self.location.origin &&
    NETWORK_ONLY_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
  ) {
    return true;
  }
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL_URLS.map((assetUrl) =>
            fetch(new Request(assetUrl, { cache: "reload" }))
              .then((resp) => (resp && resp.ok ? cache.put(assetUrl, resp) : undefined))
              .catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (msg.type === "CLEAR_CACHES") {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Never intercept POST/PUT/DELETE requests (e.g., Fyers OAuth token exchange)
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  // Ignore non-HTTP(S) schemes
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  // Always fetch live market APIs and Cloudflare /cdn-cgi/ or /api/ straight from network
  if (isNetworkOnlyUrl(url)) {
    event.respondWith(fetch(request, { cache: "no-store" }));
    return;
  }

  const isHtmlNavigation =
    request.mode === "navigate" ||
    (request.headers.get("accept") || "").includes("text/html");

  // Same-origin App Shell: Network-First so new Cloudflare deployments appear immediately
  if (isHtmlNavigation || url.origin === self.location.origin) {
    event.respondWith(
      fetch(request, { cache: "no-cache" })
        .then((networkResp) => {
          if (networkResp && networkResp.status === 200 && networkResp.type === "basic") {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkResp;
        })
        .catch(() =>
          caches.match(request).then((cached) => {
            if (cached) return cached;
            return isHtmlNavigation ? caches.match("./index.html") : Response.error();
          })
        )
    );
    return;
  }

  // External CDN assets (Google Fonts, Tailwind CDN): Stale-While-Revalidate
  event.respondWith(
    caches.match(request).then((cachedResp) => {
      const fetchPromise = fetch(request)
        .then((networkResp) => {
          if (networkResp && (networkResp.status === 200 || networkResp.type === "opaque")) {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkResp;
        })
        .catch(() => cachedResp);

      return cachedResp || fetchPromise;
    })
  );
});