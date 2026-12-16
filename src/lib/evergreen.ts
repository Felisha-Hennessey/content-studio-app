// Evergreen recycle: which posted posts did best, and when to post them again.
// Pure logic, used by the dashboard (browser) and the Claude connector (server),
// so both always agree on what's "top" and what's due.

export type Stats = {
  posted_on: string | null;      // YYYY-MM-DD the post went out
  views: number | null; likes: number | null; comments: number | null; saves: number | null; shares: number | null;
  stats_at: string | null;       // when numbers were entered (null = not yet)
  stats_skipped: boolean;        // she chose not to add numbers
  evergreen: "" | "yes" | "no";  // "" = let the numbers decide
  repost_state: "" | "reposted" | "skipped";
  repost_id: string | null;      // the new card made by "Repost it"
  repost_on: string | null;      // her own date (from "Later"); null = posted_on + REPOST_DAYS
};

export const STAT_FIELDS = [
  { id: "views", label: "Views" },
  { id: "likes", label: "Likes" },
  { id: "comments", label: "Comments" },
  { id: "saves", label: "Saves" },
  { id: "shares", label: "Shares" },
] as const;
export type StatField = (typeof STAT_FIELDS)[number]["id"];

/** Ask for numbers this many days after posting. */
export const STATS_AFTER_DAYS = 7;
/** Top posts come back around this many days after they went out (about 3 months). */
export const REPOST_DAYS = 90;
/** "Later" pushes a repost back this many days. */
export const SNOOZE_DAYS = 30;
/** Auto-picking needs at least this many posts with numbers to compare. */
export const MIN_TO_COMPARE = 3;
/** The top share of posts (by score) that count as evergreen. */
export const TOP_SHARE = 0.25;

type P = { id: string; kind: string; status: string; scheduled_at: string | null; updated_at: string; stats: Stats | null };

/** The day an evergreen post's repost card goes on the calendar: its comeback day, or today if that's passed. */
export function repostDay(info: Info, today: string): string | null {
  if (!info.top || !info.repost_on) return null;
  return info.repost_on < today ? today : info.repost_on;
}

/** Saves and shares count most: they tell Instagram a post is worth showing again. */
export function score(s: Stats | null): number | null {
  if (!s || !s.stats_at) return null;
  const n = (v: number | null) => v || 0;
  return Math.round(n(s.views) / 100 + n(s.likes) + 2 * n(s.comments) + 4 * n(s.saves) + 4 * n(s.shares));
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(ymd.slice(0, 10) + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The day a posted post went out: saved when it was marked posted, else its planned date. */
export function postedOn(p: P): string | null {
  if (p.status !== "posted") return null;
  return p.stats?.posted_on || p.scheduled_at?.slice(0, 10) || p.updated_at.slice(0, 10);
}

/** Stories vanish after a day, so they're left out of stats and reposts. */
const counts = (p: P) => p.status === "posted" && p.kind !== "story";

export type Info = {
  posted_on: string;
  score: number | null;
  rank: number | null;          // 1 = best of the posts with numbers
  top: boolean;                 // evergreen (her choice, or top by the numbers)
  why: "picked" | "numbers" | null;
  repost_on: string | null;     // when it comes back (top posts only)
  due: boolean;                 // time to repost now
  needs_stats: boolean;         // a week or more since posting and no numbers yet
  /** The repost card on the calendar (made automatically once a post turns evergreen). */
  repost_card: { id: string; on: string | null; status: string } | null;
};

/** Evergreen details for every posted (non-story) post, by id. */
export function evergreenInfo(posts: P[], today: string): Map<string, Info> {
  const out = new Map<string, Info>();
  const posted = posts.filter(counts);
  const scored = posted
    .map((p) => ({ p, s: score(p.stats) }))
    .filter((x): x is { p: P; s: number } => x.s !== null)
    .sort((a, b) => b.s - a.s);
  const rank = new Map(scored.map((x, i) => [x.p.id, i + 1]));
  const topN = scored.length >= MIN_TO_COMPARE ? Math.max(1, Math.round(scored.length * TOP_SHARE)) : 0;
  // A tie with the last top post also counts; a score of 0 never does.
  const cutoff = topN ? scored[topN - 1].s : Infinity;

  const byId = new Map(posts.map((p) => [p.id, p]));
  for (const p of posted) {
    const card = p.stats?.repost_id ? byId.get(p.stats.repost_id) : undefined;
    const on = postedOn(p)!;
    const s = p.stats;
    const sc = score(s);
    const byNumbers = sc !== null && sc > 0 && sc >= cutoff;
    const top = s?.evergreen === "yes" || (s?.evergreen !== "no" && byNumbers);
    const repost_on = top ? (s?.repost_on || addDays(on, REPOST_DAYS)) : null;
    out.set(p.id, {
      posted_on: on,
      score: sc,
      rank: rank.get(p.id) ?? null,
      top,
      why: !top ? null : s?.evergreen === "yes" ? "picked" : "numbers",
      repost_on,
      due: !!repost_on && repost_on <= today && !s?.repost_state,
      needs_stats: !s?.stats_at && !s?.stats_skipped && addDays(on, STATS_AFTER_DAYS) <= today,
      repost_card: card ? { id: card.id, on: card.scheduled_at?.slice(0, 10) || null, status: card.status } : null,
    });
  }
  return out;
}
