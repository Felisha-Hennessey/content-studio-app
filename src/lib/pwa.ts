"use client";
// Home-screen app helpers: register the service worker, and pick up photos
// shared into the app from the phone's Gallery (Android).

export function registerSW() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

export async function takeSharedFiles(): Promise<File[]> {
  if (typeof window === "undefined") return [];
  const url = new URL(window.location.href);
  if (!url.searchParams.has("shared")) return [];
  url.searchParams.delete("shared");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  if (!("caches" in window)) return [];
  try {
    const cache = await caches.open("cs-share");
    const keys = [...(await cache.keys())].sort((a: Request, b: Request) => Number(a.url.split("/").pop()) - Number(b.url.split("/").pop()));
    const out: File[] = [];
    for (const k of keys) {
      const r = await cache.match(k);
      if (!r) continue;
      const name = decodeURIComponent(r.headers.get("X-Name") || "file");
      out.push(new File([await r.blob()], name, { type: r.headers.get("Content-Type") || "" }));
    }
    for (const k of keys) await cache.delete(k);
    return out;
  } catch { return []; }
}
