const CACHE_NAME = "qr-terminal-static-v1";
const MAX_STATIC_ENTRIES = 300;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("qr-terminal-static-") && name !== CACHE_NAME).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const isStaticAsset = url.pathname.startsWith("/_next/static/");
  const isTerminalShell = url.pathname === "/terminal" || url.pathname === "/terminal/";
  if (!isStaticAsset && !isTerminalShell) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached && (isStaticAsset || !self.navigator.onLine)) return cached;
    try {
      const response = await fetch(request);
      const contentType = response.headers.get("content-type") ?? "";
      // Next's versioned `/_next/static/` namespace contains immutable build
      // assets (including manifests). Never broaden this to API or app data.
      const safeType = isStaticAsset || /text\/html/i.test(contentType);
      if (response.ok && response.type === "basic" && safeType && !response.headers.has("set-cookie")) {
        await cache.put(request, response.clone());
        const keys = await cache.keys();
        for (const key of keys.slice(0, Math.max(0, keys.length - MAX_STATIC_ENTRIES))) await cache.delete(key);
      }
      return response;
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
  })());
});
