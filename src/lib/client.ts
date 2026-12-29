"use client";
// Browser-side helpers shared by the dashboard screens.
import type { Stats } from "./evergreen";

export const MiB = 1024 * 1024;

export type MediaItem = {
  id: string; key: string; name: string; size: number; type: string;
  thumb_key: string | null; position: number; url: string; thumb_url: string | null;
};
export type PostItem = {
  id: string; title: string; kind: string; status: string; series: string;
  platforms: string[]; scheduled_at: string | null; captions: Record<string, string>;
  hashtags: string; onscreen_text: string; notes: string;
  cover_key: string | null; cover_thumb_key: string | null;
  cover_url: string | null; cover_thumb_url: string | null;
  created_at: string; updated_at: string; media: MediaItem[];
  stats: Stats | null;
};

export const STATUSES: { id: string; label: string }[] = [
  { id: "idea", label: "Idea" },
  { id: "production", label: "In production" },
  { id: "ready", label: "Ready" },
  { id: "posted", label: "Posted" },
];
export const PLATFORMS: { id: string; label: string; short: string }[] = [
  { id: "instagram", label: "Instagram", short: "IG" },
  { id: "tiktok", label: "TikTok", short: "TT" },
  { id: "facebook", label: "Facebook", short: "FB" },
  { id: "youtube", label: "YouTube", short: "YT" },
  { id: "linkedin", label: "LinkedIn", short: "IN" },
];

export function human(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < MiB) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * MiB) return `${(n / MiB).toFixed(1)} MB`;
  return `${(n / 1024 / MiB).toFixed(2)} GB`;
}

/** Fired when the server added posts on its own (evergreen repost cards), so the dashboard reloads them. */
export const POSTS_CHANGED = "studio:posts-changed";
export function noteScheduled<T extends { scheduled?: unknown[] }>(r: T): T {
  if (r.scheduled?.length && typeof window !== "undefined") window.dispatchEvent(new Event(POSTS_CHANGED));
  return r;
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}
export const post = <T = any>(path: string, body: unknown) => api<T>("POST", path, body);

export function isIOS() {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** "phone" or "computer", for upload buttons: they open this device's own files either way. */
export function deviceWord() {
  if (typeof navigator === "undefined") return "phone";
  return isIOS() || /Android|Mobi/i.test(navigator.userAgent) ? "phone" : "computer";
}

export const isVideo = (m: { type?: string; name?: string; key?: string }) =>
  (m.type || "").startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(m.name || m.key || "");

/** Local "YYYY-MM-DD" for a Date. */
export function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function parseYmd(s: string) {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function timeLabel(s: string | null) {
  if (!s || s.length < 16) return "";
  const [h, m] = s.slice(11, 16).split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
export function dateLabel(s: string | null, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) {
  if (!s) return "No date";
  return parseYmd(s).toLocaleDateString(undefined, opts);
}

/** Best small picture for a post: cover, else first file's preview. */
export function thumbOf(p: PostItem): { img?: string; video?: string } {
  if (p.cover_thumb_url) return { img: p.cover_thumb_url };
  if (p.cover_url) return { img: p.cover_url };
  const m = p.media[0];
  if (!m) return {};
  if (m.thumb_url) return { img: m.thumb_url };
  return isVideo(m) ? { video: m.url } : { img: m.url };
}

// ---------- Upload straight to storage: multipart, 3 parts at a time, resumable ----------

type Saved = { key: string; uploadId: string; partSize: number; partCount: number };

export async function uploadToStorage(
  file: Blob & { name?: string; lastModified?: number },
  opts: { folder?: "uploads" | "thumbs"; name?: string; onProgress?: (sent: number, total: number) => void; onStatus?: (s: string) => void } = {},
): Promise<string> {
  const name = opts.name || file.name || "file";
  const memo = `cs-upload:${opts.folder || "uploads"}:${name}:${file.size}:${file.lastModified || 0}`;
  let s: Saved | null = null;
  try { s = JSON.parse(localStorage.getItem(memo) || "null"); } catch {}
  let done: { PartNumber: number; ETag: string }[] = [];
  if (s) {
    try { done = (await post("/api/upload/parts", { key: s.key, uploadId: s.uploadId })).parts; opts.onStatus?.("Picking up where it left off…"); }
    catch { s = null; }
  }
  if (!s) {
    s = await post<Saved>("/api/upload/start", { filename: name, size: file.size, contentType: file.type, folder: opts.folder });
    try { localStorage.setItem(memo, JSON.stringify(s)); } catch {}
  }
  const st = s;
  const etags = new Map<number, string>(done.map((p) => [p.PartNumber, p.ETag]));
  const todo: number[] = [];
  for (let n = 1; n <= st.partCount; n++) if (!etags.has(n)) todo.push(n);
  let sent = [...etags.keys()].reduce((a, n) => a + Math.min(st.partSize, file.size - (n - 1) * st.partSize), 0);
  opts.onProgress?.(sent, file.size);
  for (let i = 0; i < todo.length; i += 30) {
    const batch = todo.slice(i, i + 30);
    const { urls } = await post<{ urls: Record<string, string> }>("/api/upload/sign", { key: st.key, uploadId: st.uploadId, partNumbers: batch });
    const queue = [...batch];
    const worker = async () => {
      for (;;) {
        const n = queue.shift(); if (n === undefined) return;
        const blob = file.slice((n - 1) * st.partSize, Math.min(file.size, n * st.partSize));
        let tries = 0;
        for (;;) {
          try {
            const r = await fetch(urls[n], { method: "PUT", body: blob });
            if (!r.ok) throw new Error(`storage ${r.status}`);
            const et = r.headers.get("ETag");
            if (!et) throw new Error("Storage didn't return an ETag (if your studio uses R2 keys, check the bucket's CORS setting)");
            etags.set(n, et); sent += blob.size; opts.onProgress?.(sent, file.size); break;
          } catch (e) {
            if (++tries >= 5) throw e;
            await new Promise((res) => setTimeout(res, 1500 * tries));
          }
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }
  opts.onStatus?.("Finishing…");
  await post("/api/upload/complete", { key: st.key, uploadId: st.uploadId, parts: [...etags].map(([PartNumber, ETag]) => ({ PartNumber, ETag })) });
  try { localStorage.removeItem(memo); } catch {}
  return st.key;
}

// ---------- Small preview pictures (so the grid doesn't load whole videos) ----------

const THUMB_W = 480;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((res) => setTimeout(() => res(null), ms))]);
}

function canvasBlob(src: CanvasImageSource, w: number, h: number): Promise<Blob | null> {
  if (!w || !h) return Promise.resolve(null);
  const scale = Math.min(1, THUMB_W / w);
  const c = document.createElement("canvas");
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((res) => {
    try { c.toBlob((b) => res(b), "image/jpeg", 0.8); } catch { res(null); }
  });
}

/** A JPEG preview from a picked file or a storage link. Null if the browser can't. */
export async function makeThumb(src: Blob | string, video: boolean): Promise<Blob | null> {
  const url = typeof src === "string" ? src : URL.createObjectURL(src);
  try {
    if (!video) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = url;
      const ok = await withTimeout(img.decode().then(() => true, () => false), 15000);
      return ok ? await canvasBlob(img, img.naturalWidth, img.naturalHeight) : null;
    }
    const v = document.createElement("video");
    v.crossOrigin = "anonymous"; v.muted = true; v.playsInline = true; v.preload = "auto";
    v.src = url;
    const got = await withTimeout(new Promise<boolean>((res) => {
      v.onerror = () => res(false);
      v.onloadeddata = () => {
        v.onseeked = () => res(true);
        v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
      };
      v.load();
    }), 20000);
    const out = got ? await canvasBlob(v, v.videoWidth, v.videoHeight) : null;
    v.removeAttribute("src"); v.load();
    return out;
  } catch {
    return null;
  } finally {
    if (typeof src !== "string") URL.revokeObjectURL(url);
  }
}

export async function uploadThumb(src: Blob | string, video: boolean, baseName: string): Promise<string | null> {
  const b = await makeThumb(src, video);
  if (!b) return null;
  try { return await uploadToStorage(b, { folder: "thumbs", name: baseName.replace(/\.[^.]+$/, "") + ".jpg" }); }
  catch { return null; }
}

// ---------- Brain dump ----------

export type IdeaFileItem = { key: string; name: string; size: number; type: string; url: string };
export type IdeaItem = {
  id: string; title: string; kind: string; status: string; body: string; links: string;
  target_date: string | null; files: IdeaFileItem[]; post_ids: string[];
  created_at: string; updated_at: string;
};
export const IDEA_KINDS: { id: string; label: string; short: string }[] = [
  { id: "note", label: "Idea", short: "Ideas" },
  { id: "youtube", label: "YouTube video", short: "YouTube" },
  { id: "blog", label: "Blog", short: "Blogs" },
  { id: "linkedin", label: "LinkedIn", short: "LinkedIn" },
];
export const IDEA_STATUSES: { id: string; label: string }[] = [
  { id: "new", label: "New" },
  { id: "drafting", label: "Drafting" },
  { id: "done", label: "Done" },
];
export const ideaKindLabel = (k: string) => IDEA_KINDS.find((x) => x.id === k)?.label || k;
