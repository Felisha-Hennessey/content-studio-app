// Link-in-bio page: one simple public page with the owner's photo, name, a
// short line and their links. It is the ONLY public page in the studio. It
// shows just what's saved here (no posts, files or settings), and only while
// the owner has it switched on.
import { db, getSetting, setSetting, workspace } from "./db";
import { isLook, type LookId, DEFAULT_LOOK } from "./themes";
import { b64url } from "./sealCore";

export type BioLink = { id: string; label: string; url: string; on: boolean };
export type Bio = { on: boolean; name: string; bio: string; photo: string; look: LookId; links: BioLink[] };

export const EMPTY_BIO: Bio = { on: false, name: "", bio: "", photo: "", look: DEFAULT_LOOK, links: [] };
export const MAX_LINKS = 30;
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Web, email, phone or text links only (never javascript: and the like). Bare "site.com" becomes https://site.com. */
export function cleanUrl(raw: unknown): string | null {
  let u = typeof raw === "string" ? raw.trim() : "";
  if (!u || u.length > 2000) return null;
  if (/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(u)) u = `mailto:${u}`;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = `https://${u}`;
  try {
    const p = new URL(u);
    if (p.protocol === "http:" || p.protocol === "https:") return p.hostname.includes(".") || p.hostname === "localhost" ? p.toString() : null;
    if (p.protocol === "mailto:" || p.protocol === "tel:" || p.protocol === "sms:") return u;
  } catch {}
  return null;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Checks and tidies what the owner (or Claude) sent. Throws a readable message on a bad link. */
export function cleanBio(a: any, prev: Bio = EMPTY_BIO): Bio {
  const out: Bio = { ...prev };
  if ("on" in a) out.on = !!a.on;
  if ("name" in a) out.name = text(a.name, 60);
  if ("bio" in a) out.bio = typeof a.bio === "string" ? a.bio.trim().slice(0, 300) : "";
  if ("look" in a && isLook(a.look)) out.look = a.look;
  if ("photo" in a) {
    const p = typeof a.photo === "string" ? a.photo : "";
    if (p && (!PHOTO_RE.test(p) || p.length > 200_000)) throw new Error("That photo couldn't be used. Try another one.");
    out.photo = p;
  }
  if ("links" in a) {
    if (!Array.isArray(a.links)) throw new Error("links must be a list");
    if (a.links.length > MAX_LINKS) throw new Error(`Up to ${MAX_LINKS} links`);
    const seen = new Set<string>();
    out.links = a.links.map((l: any, i: number) => {
      const label = text(l?.label, 80);
      const url = cleanUrl(l?.url);
      if (!label) throw new Error(`Link ${i + 1} needs a name`);
      if (!url) throw new Error(`"${label}" needs a web address (like https://…), an email or a phone number`);
      let id = typeof l?.id === "string" && /^[\w-]{4,24}$/.test(l.id) ? l.id : "";
      if (!id || seen.has(id)) id = b64url(crypto.getRandomValues(new Uint8Array(6)));
      seen.add(id);
      return { id, label, url, on: l?.on !== false };
    });
  }
  return out;
}

export async function getBio(): Promise<Bio> {
  const raw = await getSetting("bio");
  if (!raw) return { ...EMPTY_BIO };
  try { return cleanBio(JSON.parse(raw), EMPTY_BIO); } catch { return { ...EMPTY_BIO }; }
}

export async function saveBio(b: Bio): Promise<void> {
  await setSetting("bio", JSON.stringify(b));
}

/** Count a visit ('_view') or a tap on a link, per day. */
export async function countBio(linkId: string, zoneDay: string): Promise<void> {
  const d = await db();
  await d.prepare(`INSERT INTO bio_clicks (workspace_id, link_id, day, n) VALUES (?, ?, ?, 1) ON CONFLICT (workspace_id, link_id, day) DO UPDATE SET n = n + 1`)
    .bind(workspace(), linkId, zoneDay).run();
}

/** Visits and taps in the last 30 days: { _view: 12, <linkId>: 4, ... } */
export async function bioCounts(sinceDay: string): Promise<Record<string, number>> {
  const d = await db();
  const rows = (await d.prepare(`SELECT link_id, SUM(n) AS n FROM bio_clicks WHERE workspace_id = ? AND day >= ? GROUP BY link_id`).bind(workspace(), sinceDay).all<{ link_id: string; n: number }>()).results;
  return Object.fromEntries(rows.map((r) => [r.link_id, Number(r.n) || 0]));
}
