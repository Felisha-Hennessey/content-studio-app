"use client";
// Getting a post's files onto the phone, and captions onto the clipboard.
//
// iPhone (Safari): the only way into Photos is the share sheet. We load the
// files into memory, then hand them all to navigator.share; the sheet shows
// "Save Video" or "Save N Images".
// Android (Samsung, Chrome) and computers: downloads land in the Download
// folder, which Samsung Gallery and Google Photos show, and Instagram's picker
// can see. Pictures are loaded first and saved in one go; a video goes through
// Chrome's own download manager so big files don't sit in memory.

import { isIOS, isVideo, MediaItem, MiB, post } from "./client";

/** The share sheet needs the whole file in memory, so cap it. */
export const SHARE_MAX = 1500 * MiB;

export function isAndroid() {
  return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

export function mimeOf(m: { type?: string; name?: string; key?: string }) {
  if (m.type && m.type.includes("/")) return m.type;
  const n = (m.name || m.key || "").toLowerCase();
  if (/\.(mp4|m4v)$/.test(n)) return "video/mp4";
  if (n.endsWith(".mov")) return "video/quicktime";
  if (n.endsWith(".webm")) return "video/webm";
  if (/\.jpe?g$/.test(n)) return "image/jpeg";
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".webp")) return "image/webp";
  if (n.endsWith(".heic")) return "image/heic";
  return isVideo(m) ? "video/mp4" : "image/jpeg";
}

/** File names that keep carousel order when sorted: "01 name.jpg". */
export function orderedName(m: MediaItem, i: number, count: number) {
  const base = (m.name || m.key.split("/").pop() || "file").replace(/[\\/:*?"<>|]/g, "_");
  return count > 1 ? `${String(i + 1).padStart(2, "0")} ${base}` : base;
}

/** Load files from storage into memory, reporting overall progress 0-100. */
export async function loadFiles(media: MediaItem[], onPct: (pct: number) => void): Promise<File[]> {
  const total = media.reduce((a, m) => a + (m.size || 0), 0) || 1;
  let got = 0;
  const out: File[] = [];
  for (let i = 0; i < media.length; i++) {
    const m = media[i];
    const r = await fetch(m.url);
    if (!r.ok || !r.body) throw new Error(`Storage said ${r.status}`);
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      onPct(Math.min(99, Math.floor((got / total) * 100)));
    }
    out.push(new File(chunks as BlobPart[], orderedName(m, i, media.length), { type: mimeOf(m) }));
  }
  onPct(100);
  return out;
}

export function canShareFiles(files: File[]) {
  try { return !!navigator.canShare?.({ files }); } catch { return false; }
}

/** Open the share sheet. Returns "shared", "cancelled" or "needs-tap" (the browser wants a fresh tap). */
export async function shareFiles(files: File[]): Promise<"shared" | "cancelled" | "needs-tap"> {
  try {
    await navigator.share({ files });
    return "shared";
  } catch (e: any) {
    if (e?.name === "AbortError") return "cancelled";
    if (e?.name === "NotAllowedError") return "needs-tap";
    throw e;
  }
}

/** Save files already in memory as downloads, one after another. */
export async function downloadFiles(files: File[]) {
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const a = document.createElement("a");
    a.href = url; a.download = f.name; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    await new Promise((r) => setTimeout(r, 400));
  }
}

/** Hand one stored file to the browser's download manager (good for big videos). */
export async function downloadDirect(m: MediaItem) {
  const { url } = await post<{ url: string }>("/api/files/link", { key: m.key, attachment: true });
  window.location.href = url;
}

/** Copy text, with an older fallback for browsers that refuse the clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try {
    const t = document.createElement("textarea");
    t.value = text; t.setAttribute("readonly", "");
    t.style.position = "fixed"; t.style.top = "0"; t.style.opacity = "0";
    document.body.appendChild(t);
    t.select(); t.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  } catch { return false; }
}

export { isIOS };
