// Content Studio service worker.
// Only one job: when photos or videos are shared into the app from the phone's
// Gallery (Android home-screen app), hold them until the page picks them up.
// Everything else goes to the network as normal; nothing is cached.
const SHARE_CACHE = "cs-share";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== "/share-target") return;
  e.respondWith((async () => {
    try {
      const form = await e.request.formData();
      const files = form.getAll("media").filter((f) => f && typeof f === "object" && "size" in f);
      const cache = await caches.open(SHARE_CACHE);
      for (const k of await cache.keys()) await cache.delete(k);
      let i = 0;
      for (const f of files) {
        await cache.put(`/shared/${i++}`, new Response(f, {
          headers: { "Content-Type": f.type || "application/octet-stream", "X-Name": encodeURIComponent(f.name || `file-${i}`) },
        }));
      }
    } catch (err) {
      console.error("share failed", err);
    }
    return Response.redirect("/?shared=1#calendar", 303);
  })());
});
