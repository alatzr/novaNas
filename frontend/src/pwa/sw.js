/* NovaNAS Minimal PWA Service Worker — immutable ?v= static asset cache only */
const CACHE_NAME = "novanas-static-__BUILD_HASH__";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableStaticRequest(req) {
  if (!req || req.method !== "GET") return false;
  if (req.headers.get("range")) return false;
  const accept = req.headers.get("accept") || "";
  if (accept.includes("text/event-stream")) return false;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return false;
  }
  if (url.origin !== self.location.origin) return false;

  const p = url.pathname;
  if (p.startsWith("/api/") || p === "/api" || p.startsWith("/m/") || p === "/m") {
    return false;
  }
  if (p === "/" || p === "/index.html" || p === "/static/index.html" || p === "/sw.js" || p === "/static/sw.js") {
    return false;
  }
  // Cache ONLY versioned (?v=...) static assets (CSS, JS, chunks, SVG, icons)
  if (!url.searchParams.has("v")) return false;
  return /\.(?:js|css|svg|webp|png|ico|woff2?)$/i.test(p);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!isCacheableStaticRequest(req)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((resp) => {
          if (resp && resp.ok && resp.type === "basic") {
            const ct = resp.headers.get("content-type") || "";
            if (!ct.includes("text/event-stream")) {
              cache.put(req, resp.clone()).catch(() => {});
            }
          }
          return resp;
        });
      })
    )
  );
});
