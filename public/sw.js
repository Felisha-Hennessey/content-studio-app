// Content Studio service worker.
// Two jobs: (1) when photos or videos are shared into the app from the phone's
// Gallery (Android home-screen app), hold them until the page picks them up;
// (2) show post reminders (push notifications) and open the post when tapped.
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

// Post reminders. Every push must show a notification (iPhone requires it).
self.addEventListener("push", (e) => {
  let n = {};
  try { n = e.data ? e.data.json() : {}; } catch (err) { n = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(n.title || "Content Studio", {
    body: n.body || "",
    tag: n.tag || undefined,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: typeof n.url === "string" && n.url.startsWith("/") && !n.url.startsWith("//") ? n.url : "/#post" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/#post";
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin !== self.location.origin) continue;
      try { await w.focus(); } catch (err) {}
      w.postMessage({ type: "open", url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
