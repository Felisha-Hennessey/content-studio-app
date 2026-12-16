// Posts database: Cloudflare D1 (SQLite), bound to the Worker as `DB`.
// Tables are created on first use, so there's no separate setup step.
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { addDays, evergreenInfo, repostDay, SNOOZE_DAYS, type Stats } from "./evergreen";
import { PUSH_SCHEMA } from "./pushCore";

type Stmt = {
  bind(...v: unknown[]): Stmt;
  all<T = any>(): Promise<{ results: T[] }>;
  first<T = any>(): Promise<T | null>;
  run(): Promise<unknown>;
};
type D1 = { prepare(sql: string): Stmt; batch(s: Stmt[]): Promise<unknown> };

export const STATUSES = ["idea", "production", "ready", "posted"] as const;
export const PLATFORMS = ["instagram", "tiktok", "facebook", "youtube", "linkedin"] as const;
/** story = an Instagram Stories storyboard (frames in order); it never shows on the feed grid. */
export const KINDS = ["video", "image", "carousel", "story"] as const;
export const CAPTION_KEYS = ["instagram", "tiktok", "facebook", "youtube", "shorts", "linkedin"] as const;

export type Media = {
  id: string; key: string; name: string; size: number; type: string;
  thumb_key: string | null; position: number;
};
export type Post = {
  id: string; title: string; kind: string; status: string; series: string;
  platforms: string[]; scheduled_at: string | null; captions: Record<string, string>;
  hashtags: string; onscreen_text: string; notes: string;
  cover_key: string | null; cover_thumb_key: string | null;
  created_at: string; updated_at: string; media: Media[];
  /** Results and evergreen choices (null until it's posted). */
  stats: Stats | null;
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'video',
    status TEXT NOT NULL DEFAULT 'idea',
    series TEXT NOT NULL DEFAULT '',
    platforms TEXT NOT NULL DEFAULT '["instagram"]',
    scheduled_at TEXT,
    captions TEXT NOT NULL DEFAULT '{}',
    hashtags TEXT NOT NULL DEFAULT '',
    onscreen_text TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    cover_key TEXT,
    cover_thumb_key TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS posts_ws_date ON posts (workspace_id, scheduled_at)`,
  `CREATE TABLE IF NOT EXISTS post_media (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    key TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL DEFAULT '',
    thumb_key TEXT,
    position INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS media_post ON post_media (post_id, position)`,
  `CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'note',
    status TEXT NOT NULL DEFAULT 'new',
    body TEXT NOT NULL DEFAULT '',
    links TEXT NOT NULL DEFAULT '',
    target_date TEXT,
    files TEXT NOT NULL DEFAULT '[]',
    post_ids TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ideas_ws_updated ON ideas (workspace_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS settings (
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (workspace_id, name)
  )`,
  // Parts of uploads in progress (built-in storage only; worker.ts writes them).
  `CREATE TABLE IF NOT EXISTS upload_parts (
    upload_id TEXT NOT NULL,
    key TEXT NOT NULL,
    part INTEGER NOT NULL,
    etag TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (upload_id, part)
  )`,
  // How a posted post did, and its evergreen (repost) choices. One row per post.
  `CREATE TABLE IF NOT EXISTS post_stats (
    workspace_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    posted_on TEXT,
    views INTEGER, likes INTEGER, comments INTEGER, saves INTEGER, shares INTEGER,
    stats_at TEXT,
    stats_skipped INTEGER NOT NULL DEFAULT 0,
    evergreen TEXT NOT NULL DEFAULT '',
    repost_state TEXT NOT NULL DEFAULT '',
    repost_id TEXT,
    repost_on TEXT,
    PRIMARY KEY (workspace_id, post_id)
  )`,
  `CREATE TABLE IF NOT EXISTS login_failures (k TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)`,
  // Phones that get post reminders, and reminders already sent.
  ...PUSH_SCHEMA,
  // Link-in-bio page: visits (link_id '_view') and taps per link per day.
  `CREATE TABLE IF NOT EXISTS bio_clicks (
    workspace_id TEXT NOT NULL,
    link_id TEXT NOT NULL,
    day TEXT NOT NULL,
    n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, link_id, day)
  )`,
];

let ready: Promise<void> | null = null;

export async function db(): Promise<D1> {
  const { env } = await getCloudflareContext({ async: true });
  const d = (env as any).DB as D1 | undefined;
  if (!d) throw new Error("The posts database isn't connected yet (no DB binding on the Worker)");
  if (!ready) ready = d.batch(SCHEMA.map((s) => d.prepare(s))).then(() => undefined).catch((e) => { ready = null; throw e; });
  await ready;
  return d;
}

/** Every row carries a workspace so a second user can be added later. */
export function workspace(): string {
  return process.env.WORKSPACE_ID?.trim() || "main";
}

export const now = () => new Date().toISOString();
export const str = (v: unknown, max = 20000) => (typeof v === "string" ? v.slice(0, max) : "");

function rowToStats(r: any): Stats {
  return {
    posted_on: r.posted_on ?? null,
    views: r.views ?? null, likes: r.likes ?? null, comments: r.comments ?? null, saves: r.saves ?? null, shares: r.shares ?? null,
    stats_at: r.stats_at ?? null, stats_skipped: !!r.stats_skipped,
    evergreen: r.evergreen === "yes" || r.evergreen === "no" ? r.evergreen : "",
    repost_state: r.repost_state === "reposted" || r.repost_state === "skipped" ? r.repost_state : "",
    repost_id: r.repost_id ?? null, repost_on: r.repost_on ?? null,
  };
}

function rowToPost(r: any, media: Media[], stats: Map<string, Stats>): Post {
  let captions: Record<string, string> = {};
  let platforms: string[] = [];
  try { captions = JSON.parse(r.captions || "{}"); } catch {}
  try { platforms = JSON.parse(r.platforms || "[]"); } catch {}
  return { ...r, captions, platforms, media, stats: stats.get(r.id) || null };
}

async function statsFor(d: D1, ids: string[]): Promise<Map<string, Stats>> {
  const out = new Map<string, Stats>();
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const { results } = await d
      .prepare(`SELECT * FROM post_stats WHERE workspace_id = ? AND post_id IN (${chunk.map(() => "?").join(",")})`)
      .bind(workspace(), ...chunk)
      .all();
    for (const r of results) out.set(r.post_id, rowToStats(r));
  }
  return out;
}

async function mediaFor(d: D1, ids: string[]): Promise<Map<string, Media[]>> {
  const out = new Map<string, Media[]>();
  if (!ids.length) return out;
  // D1 caps bound parameters per query, so go in chunks.
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const { results } = await d
      .prepare(`SELECT * FROM post_media WHERE workspace_id = ? AND post_id IN (${chunk.map(() => "?").join(",")}) ORDER BY position`)
      .bind(workspace(), ...chunk)
      .all();
    for (const m of results) {
      const list = out.get(m.post_id) || [];
      list.push(m);
      out.set(m.post_id, list);
    }
  }
  return out;
}

export async function listPosts(): Promise<Post[]> {
  const d = await db();
  const { results } = await d
    .prepare(`SELECT * FROM posts WHERE workspace_id = ? ORDER BY scheduled_at IS NULL, scheduled_at, created_at`)
    .bind(workspace())
    .all();
  const ids = results.map((r: any) => r.id);
  const media = await mediaFor(d, ids);
  const stats = await statsFor(d, ids);
  return results.map((r: any) => rowToPost(r, media.get(r.id) || [], stats));
}

export async function getPost(id: string): Promise<Post | null> {
  const d = await db();
  const r = await d.prepare(`SELECT * FROM posts WHERE workspace_id = ? AND id = ?`).bind(workspace(), id).first();
  if (!r) return null;
  const media = await mediaFor(d, [id]);
  return rowToPost(r, media.get(id) || [], await statsFor(d, [id]));
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/** Turn client input into column values, ignoring anything unknown. */
function clean(input: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ("title" in input) out.title = str(input.title, 300);
  if ("kind" in input && (KINDS as readonly string[]).includes(input.kind)) out.kind = input.kind;
  if ("status" in input && (STATUSES as readonly string[]).includes(input.status)) out.status = input.status;
  if ("series" in input) out.series = str(input.series, 100);
  if ("platforms" in input && Array.isArray(input.platforms))
    out.platforms = JSON.stringify(input.platforms.filter((p: string) => (PLATFORMS as readonly string[]).includes(p)));
  if ("scheduled_at" in input)
    out.scheduled_at = typeof input.scheduled_at === "string" && DATE_RE.test(input.scheduled_at) ? input.scheduled_at : null;
  if ("captions" in input && input.captions && typeof input.captions === "object") {
    const c: Record<string, string> = {};
    for (const k of CAPTION_KEYS) if (typeof input.captions[k] === "string") c[k] = input.captions[k].slice(0, 10000);
    out.captions = JSON.stringify(c);
  }
  for (const k of ["hashtags", "onscreen_text", "notes"]) if (k in input) out[k] = str(input[k]);
  for (const k of ["cover_key", "cover_thumb_key"])
    if (k in input) out[k] = typeof input[k] === "string" && validKey(input[k]) ? input[k] : null;
  return out;
}

export function validKey(k: string): boolean {
  return /^(uploads|thumbs)\/[\w.\-/ ]+$/.test(k) && !k.includes("..");
}

export async function createPost(input: any): Promise<Post> {
  const d = await db();
  const id = crypto.randomUUID();
  const vals = { status: "idea", kind: "video", platforms: '["instagram"]', ...clean(input) };
  const cols = Object.keys(vals);
  await d
    .prepare(`INSERT INTO posts (id, workspace_id, created_at, updated_at, ${cols.join(", ")}) VALUES (?, ?, ?, ?, ${cols.map(() => "?").join(", ")})`)
    .bind(id, workspace(), now(), now(), ...cols.map((c) => (vals as any)[c]))
    .run();
  if (vals.status === "posted") await notePosted(id, input.posted_on);
  return (await getPost(id))!;
}

export async function updatePost(id: string, input: any): Promise<Post | null> {
  const d = await db();
  const vals = clean(input);
  const cols = Object.keys(vals);
  if (cols.length) {
    await d
      .prepare(`UPDATE posts SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE workspace_id = ? AND id = ?`)
      .bind(...cols.map((c) => vals[c]), now(), workspace(), id)
      .run();
  }
  if (vals.status === "posted") await notePosted(id, input.posted_on);
  return getPost(id);
}

export async function deletePost(id: string): Promise<void> {
  const d = await db();
  await d.batch([
    d.prepare(`DELETE FROM post_stats WHERE workspace_id = ? AND post_id = ?`).bind(workspace(), id),
    d.prepare(`DELETE FROM post_media WHERE workspace_id = ? AND post_id = ?`).bind(workspace(), id),
    d.prepare(`DELETE FROM posts WHERE workspace_id = ? AND id = ?`).bind(workspace(), id),
  ]);
}

/** Swap dates so posts appear in the given order on the grid (newest first). */
export async function reorderByDates(idsNewestFirst: string[]): Promise<void> {
  const d = await db();
  const posts = (await listPosts()).filter((p) => idsNewestFirst.includes(p.id) && p.scheduled_at && p.status !== "posted");
  if (posts.length !== idsNewestFirst.length) throw new Error("Some of those posts can't be moved (no date, or already posted)");
  const dates = posts.map((p) => p.scheduled_at!).sort().reverse();
  await d.batch(
    idsNewestFirst.map((id, i) =>
      d.prepare(`UPDATE posts SET scheduled_at = ?, updated_at = ? WHERE workspace_id = ? AND id = ?`).bind(dates[i], now(), workspace(), id),
    ),
  );
}

export async function addMedia(postId: string, items: any[]): Promise<void> {
  const d = await db();
  const r = await d.prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM post_media WHERE workspace_id = ? AND post_id = ?`).bind(workspace(), postId).first<{ m: number }>();
  let pos = (r?.m ?? -1) + 1;
  const stmts = items
    .filter((m) => typeof m?.key === "string" && validKey(m.key))
    .map((m) =>
      d.prepare(`INSERT INTO post_media (id, workspace_id, post_id, key, name, size, type, thumb_key, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(crypto.randomUUID(), workspace(), postId, m.key, str(m.name, 300), Number(m.size) || 0, str(m.type, 100),
          typeof m.thumb_key === "string" && validKey(m.thumb_key) ? m.thumb_key : null, pos++),
    );
  if (stmts.length) await d.batch(stmts);
  await d.prepare(`UPDATE posts SET updated_at = ? WHERE workspace_id = ? AND id = ?`).bind(now(), workspace(), postId).run();
}

export async function removeMedia(postId: string, mediaId: string): Promise<void> {
  const d = await db();
  await d.prepare(`DELETE FROM post_media WHERE workspace_id = ? AND post_id = ? AND id = ?`).bind(workspace(), postId, mediaId).run();
}

export async function orderMedia(postId: string, mediaIds: string[]): Promise<void> {
  const d = await db();
  await d.batch(
    mediaIds.map((id, i) =>
      d.prepare(`UPDATE post_media SET position = ? WHERE workspace_id = ? AND post_id = ? AND id = ?`).bind(i, workspace(), postId, id),
    ),
  );
}

export async function setMediaThumb(postId: string, mediaId: string, thumbKey: string): Promise<void> {
  if (!validKey(thumbKey)) return;
  const d = await db();
  await d.prepare(`UPDATE post_media SET thumb_key = ? WHERE workspace_id = ? AND post_id = ? AND id = ?`).bind(thumbKey, workspace(), postId, mediaId).run();
}

export async function getSetting(name: string): Promise<string | null> {
  const d = await db();
  const r = await d.prepare(`SELECT value FROM settings WHERE workspace_id = ? AND name = ?`).bind(workspace(), name).first<{ value: string }>();
  return r ? r.value : null;
}

export async function setSetting(name: string, value: string): Promise<void> {
  const d = await db();
  await d
    .prepare(`INSERT INTO settings (workspace_id, name, value) VALUES (?, ?, ?) ON CONFLICT (workspace_id, name) DO UPDATE SET value = excluded.value`)
    .bind(workspace(), name, value)
    .run();
}

// ---------- Results and evergreen (repost) choices ----------

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** The studio owner's "today" (their saved time zone). */
export async function studioToday(): Promise<string> {
  const saved = await getSetting("timezone").catch(() => null);
  for (const z of [saved, process.env.TIMEZONE, "America/Chicago"]) {
    if (!z) continue;
    try { return new Intl.DateTimeFormat("en-CA", { timeZone: z }).format(new Date()); } catch {}
  }
  return new Date().toISOString().slice(0, 10);
}

/** Remember the day a post went out (first time it's marked posted). */
async function notePosted(id: string, day?: unknown) {
  const d = await db();
  const today = await studioToday();
  const r = await d.prepare(`SELECT scheduled_at FROM posts WHERE workspace_id = ? AND id = ?`).bind(workspace(), id).first<{ scheduled_at: string | null }>();
  const planned = r?.scheduled_at?.slice(0, 10);
  // Its planned day if that's already here (marked posted a bit late), else today.
  const on = typeof day === "string" && YMD.test(day) ? day : planned && planned <= today ? planned : today;
  await d
    .prepare(`INSERT INTO post_stats (workspace_id, post_id, posted_on) VALUES (?, ?, ?)
      ON CONFLICT (workspace_id, post_id) DO UPDATE SET posted_on = COALESCE(post_stats.posted_on, excluded.posted_on)`)
    .bind(workspace(), id, on)
    .run();
}

export type StatsInput = {
  views?: unknown; likes?: unknown; comments?: unknown; saves?: unknown; shares?: unknown;
  skip?: boolean;                       // "no numbers for this one"
  evergreen?: "auto" | "yes" | "no";
  repost?: "later" | "skip" | "undo";   // choices on a due repost
  posted_on?: string;                   // fix the day it went out
};

const count = (v: unknown): number | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 2_000_000_000) : undefined;
};

/** Save numbers and/or evergreen choices on a post. Returns the post. */
export async function saveStats(id: string, input: StatsInput): Promise<Post | null> {
  const p = await getPost(id);
  if (!p) return null;
  const d = await db();
  const s = p.stats;
  const set: Record<string, unknown> = {};
  let gotNumbers = false;
  for (const k of ["views", "likes", "comments", "saves", "shares"] as const) {
    const v = count(input[k]);
    if (v !== undefined) { set[k] = v; if (v !== null) gotNumbers = true; }
  }
  if (gotNumbers) { set.stats_at = now(); set.stats_skipped = 0; }
  if (input.skip) set.stats_skipped = 1;
  if (input.evergreen) set.evergreen = input.evergreen === "auto" ? "" : input.evergreen;
  if (typeof input.posted_on === "string" && YMD.test(input.posted_on)) set.posted_on = input.posted_on;
  if (input.repost === "skip") set.repost_state = "skipped";
  if (input.repost === "undo") { set.repost_state = ""; set.repost_on = null; }
  if (input.repost === "later") {
    set.repost_on = addDays(await studioToday(), SNOOZE_DAYS);
  }
  if (!s?.posted_on && !("posted_on" in set)) set.posted_on = p.scheduled_at?.slice(0, 10) || p.updated_at.slice(0, 10);
  const cols = Object.keys(set);
  if (!cols.length) return p;
  await d
    .prepare(`INSERT INTO post_stats (workspace_id, post_id, ${cols.join(", ")}) VALUES (?, ?, ${cols.map(() => "?").join(", ")})
      ON CONFLICT (workspace_id, post_id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}`)
    .bind(workspace(), id, ...cols.map((c) => set[c]))
    .run();
  return getPost(id);
}

/** "Repost it": a fresh card with the same files and captions, ready to give a new date. */
export async function makeRepost(id: string, scheduledAt?: string | null): Promise<{ original: Post; repost: Post } | null> {
  const p = await getPost(id);
  if (!p) return null;
  const when = p.stats?.posted_on || p.scheduled_at?.slice(0, 10) || "";
  const nice = when ? new Date(when + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
  const note = `Repost of “${p.title || "Untitled"}”${nice ? ` (first posted ${nice})` : ""}. Freshen the hook, cover or first line so it feels new.`;
  const copy = await createPost({
    title: p.title.startsWith("Repost: ") ? p.title : `Repost: ${p.title || "Untitled"}`.slice(0, 300),
    kind: p.kind, status: "ready", series: p.series, platforms: p.platforms,
    scheduled_at: typeof scheduledAt === "string" && DATE_RE.test(scheduledAt) ? scheduledAt : null,
    captions: p.captions, hashtags: p.hashtags, onscreen_text: p.onscreen_text,
    notes: p.notes.trim() ? `${note}\n\n${p.notes}` : note,
    cover_key: p.cover_key, cover_thumb_key: p.cover_thumb_key,
  });
  if (p.media.length) await addMedia(copy.id, p.media);
  const d = await db();
  await d
    .prepare(`INSERT INTO post_stats (workspace_id, post_id, posted_on, repost_state, repost_id) VALUES (?, ?, ?, 'reposted', ?)
      ON CONFLICT (workspace_id, post_id) DO UPDATE SET repost_state = 'reposted', repost_id = excluded.repost_id`)
    .bind(workspace(), id, when || null, copy.id)
    .run();
  return { original: (await getPost(id))!, repost: (await getPost(copy.id))! };
}

const sameTitle = (a: string, b: string) => {
  const t = (x: string) => x.replace(/^repost:\s*/i, "").trim().toLowerCase();
  return !!t(a) && t(a) === t(b);
};

/**
 * Evergreen posts go straight onto the calendar: as soon as a post turns evergreen (by its numbers or
 * her "Yes"), its repost card is made on the day it comes back. Runs after numbers are saved and
 * whenever the posts load, so it also catches posts that turn evergreen because others got numbers.
 * If she already put a copy on the calendar herself, that card is linked instead of making a second.
 * Returns the cards it made.
 */
export async function scheduleReposts(posts?: Post[]): Promise<Post[]> {
  const all = posts || (await listPosts());
  const today = await studioToday();
  const info = evergreenInfo(all, today);
  const linked = new Set(all.map((p) => p.stats?.repost_id).filter(Boolean));
  const d = await db();
  const made: Post[] = [];
  for (const p of all) {
    const i = info.get(p.id);
    const day = i && !p.stats?.repost_state ? repostDay(i, today) : null;
    if (!day) continue;
    // Claim it first, so two open devices can't both make a card.
    const claim = (await d
      .prepare(`UPDATE post_stats SET repost_state = 'reposted' WHERE workspace_id = ? AND post_id = ? AND repost_state = ''`)
      .bind(workspace(), p.id)
      .run()) as { meta?: { changes?: number } };
    if (claim?.meta?.changes === 0) continue;
    const since = i!.posted_on;
    const keys = new Set(p.media.map((m) => m.key));
    const handmade = all.find((q) =>
      q.id !== p.id && !linked.has(q.id) && q.created_at > p.created_at && q.created_at.slice(0, 10) >= since &&
      (q.media.some((m) => keys.has(m.key)) || sameTitle(q.title, p.title)));
    if (handmade) {
      linked.add(handmade.id);
      await d.prepare(`UPDATE post_stats SET repost_id = ? WHERE workspace_id = ? AND post_id = ?`).bind(handmade.id, workspace(), p.id).run();
      continue;
    }
    try {
      const r = await makeRepost(p.id, day);
      if (r) made.push(r.repost);
    } catch (e) {
      await d.prepare(`UPDATE post_stats SET repost_state = '' WHERE workspace_id = ? AND post_id = ?`).bind(workspace(), p.id).run();
      throw e;
    }
  }
  return made;
}
