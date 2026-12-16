"use client";

import { useState } from "react";
import { dateLabel, IdeaItem, noteScheduled, post, PostItem, ymd } from "@/lib/client";
import type { Info } from "@/lib/evergreen";
import PostCard from "./PostCard";
import { CLAUDE_HINT, StatsForm } from "./Results";

/** Posts out this many days or less, with numbers, show under "Still growing?". */
const UPDATE_DAYS = 60;
const compact = (n: number | null | undefined) =>
  n === null || n === undefined ? "–" : new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);

/**
 * What needs posting: late, today, the next 7 days, and ready posts with no date.
 * Plus evergreen recycle: top posts due to go out again, and posts waiting for their numbers.
 */
export default function ToPostTab({ posts, ideas, info, onOpen, onSaved, onRepost }: {
  posts: PostItem[]; ideas: IdeaItem[] | null; info: Map<string, Info>;
  onOpen: (p: PostItem) => void; onSaved: (p: PostItem) => void; onRepost: (orig: PostItem, copy: PostItem) => void;
}) {
  const [statsFor, setStatsFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const now = new Date();
  const today = ymd(now);
  const week = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
  const open = posts.filter((p) => p.status !== "posted");
  const day = (p: PostItem) => p.scheduled_at!.slice(0, 10);
  const byDate = (a: PostItem, b: PostItem) => (a.scheduled_at! < b.scheduled_at! ? -1 : 1);

  const late = open.filter((p) => p.scheduled_at && day(p) < today).sort(byDate);
  const todays = open.filter((p) => p.scheduled_at && day(p) === today).sort(byDate);
  const soon = open.filter((p) => p.scheduled_at && day(p) > today && day(p) <= week).sort(byDate);
  const undated = open.filter((p) => !p.scheduled_at && p.status === "ready");
  const postedToday = posts.filter((p) => p.status === "posted" && p.scheduled_at && day(p) === today);

  const repostDue = posts.filter((p) => info.get(p.id)?.due).sort((a, b) => (info.get(b.id)!.score ?? 0) - (info.get(a.id)!.score ?? 0));
  const needStats = posts.filter((p) => info.get(p.id)?.needs_stats).sort((a, b) => (info.get(b.id)!.posted_on < info.get(a.id)!.posted_on ? -1 : 1));
  // Recent posts that already have numbers: these often keep growing, so they're easy to update here.
  const monthAgo = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - UPDATE_DAYS));
  const growing = posts
    .filter((p) => { const i = info.get(p.id); return i && p.stats?.stats_at && i.posted_on >= monthAgo; })
    .sort((a, b) => (info.get(b.id)!.posted_on < info.get(a.id)!.posted_on ? -1 : 1));
  // Evergreen repost cards already on the calendar, past the next 7 days (those show above).
  const byId = new Map(posts.map((p) => [p.id, p]));
  const comingBack = posts
    .map((p) => { const c = info.get(p.id)?.repost_card; return c && c.status !== "posted" && c.on && c.on > week ? byId.get(c.id) : undefined; })
    .filter((c): c is PostItem => !!c)
    .sort(byDate);

  async function act(p: PostItem, body: Record<string, unknown>) {
    setBusy(p.id); setErr("");
    try {
      const r = noteScheduled(await post<{ post: PostItem; repost?: PostItem; scheduled?: PostItem[] }>(`/api/posts/${p.id}/stats`, body));
      if (r.repost) onRepost(r.post, r.repost); else onSaved(r.post);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(null); }
  }

  const section = (title: string, list: PostItem[], withDate: boolean, note?: string) =>
    list.length > 0 && (
      <div className="card">
        <h2>{title}</h2>
        {note && <p className="muted" style={{ margin: 0 }}>{note}</p>}
        {list.map((p) => <PostCard key={p.id} p={p} onOpen={onOpen} showDate={withDate ? dateLabel(p.scheduled_at) : undefined} />)}
      </div>
    );

  const nothing = !late.length && !todays.length && !soon.length && !undated.length;
  return (
    <>
      <div className="tiles">
        <div className="tile"><b>{todays.length + late.length}</b><span>Post today</span></div>
        <div className="tile"><b>{todays.length + late.length + soon.length}</b><span>Next 7 days</span></div>
        <div className="tile"><b>{ideas ? ideas.filter((i) => i.status !== "done").length : "–"}</b><span>Ideas waiting</span></div>
      </div>
      <p className="muted" style={{ marginTop: -4 }}>Tap a post to save its files, copy captions and mark it posted.</p>
      {err && <p className="err">{err}</p>}
      {repostDue.length > 0 && (
        <div className="card recycle">
          <h2>♻ Time to repost</h2>
          <p className="muted" style={{ margin: 0 }}>Some of your best posts, about 3 months on. “Repost it” makes a fresh card with the same files and captions, ready for a new date.</p>
          {repostDue.map((p) => (
            <div key={p.id} className="evrow">
              <PostCard p={p} onOpen={onOpen} showDate={`Posted ${dateLabel(info.get(p.id)!.posted_on, { month: "short", day: "numeric" })}`} />
              <div className="evbtns">
                <button disabled={busy === p.id} onClick={() => act(p, { repost: "make" })}>Repost it</button>
                <button className="light" disabled={busy === p.id} onClick={() => act(p, { repost: "later" })}>Later</button>
                <button className="light" disabled={busy === p.id} onClick={() => act(p, { repost: "skip" })}>Skip</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {section("Today", todays, false)}
      {section("Late", late, true, "Planned for an earlier day and not marked posted yet.")}
      {section("Next 7 days", soon, true)}
      {section("Ready, no date yet", undated, false)}
      {nothing && <div className="card"><p className="muted" style={{ margin: 0 }}>Nothing to post this week. Plan posts in Calendar.</p></div>}
      {section("Posted today", postedToday, false)}
      {needStats.length > 0 && (
        <div className="card">
          <h2>How did these do?</h2>
          <p className="muted" style={{ margin: 0 }}>Add each post’s numbers from Instagram Insights so your best ones come back to repost. {CLAUDE_HINT}</p>
          {needStats.slice(0, 8).map((p) => (
            <div key={p.id} className="evrow">
              <PostCard p={p} onOpen={onOpen} showDate={`Posted ${dateLabel(info.get(p.id)!.posted_on, { month: "short", day: "numeric" })}`} />
              {statsFor === p.id ? (
                <StatsForm p={p} hint={false} onSaved={(x) => { setStatsFor(null); onSaved(x); }} onSkip={() => { setStatsFor(null); act(p, { skip: true }); }} />
              ) : (
                <div className="evbtns">
                  <button onClick={() => setStatsFor(p.id)}>Add numbers</button>
                  <button className="light" disabled={busy === p.id} onClick={() => act(p, { skip: true })}>Skip</button>
                </div>
              )}
            </div>
          ))}
          {needStats.length > 8 && <p className="muted" style={{ margin: 0 }}>+ {needStats.length - 8} more after these.</p>}
        </div>
      )}
      {growing.length > 0 && (
        <details className="card evbank">
          <summary><h2>Still growing? Update numbers</h2><span className="chev" aria-hidden="true">›</span></summary>
          <p className="muted" style={{ margin: 0 }}>Posts from the last {UPDATE_DAYS} days that already have numbers. If one kept growing, put in the new numbers and your best posts re-rank.</p>
          {growing.map((p) => (
            <div key={p.id} className="evrow">
              <PostCard p={p} onOpen={onOpen} showDate={`Posted ${dateLabel(info.get(p.id)!.posted_on, { month: "short", day: "numeric" })}`} />
              {statsFor === p.id ? (
                <StatsForm p={p} hint={false} onSaved={(x) => { setStatsFor(null); onSaved(x); }} onCancel={() => setStatsFor(null)} />
              ) : (
                <div className="evbtns">
                  <span className="muted grownow">{compact(p.stats?.views)} views · {compact(p.stats?.saves)} saves · {compact(p.stats?.shares)} shares</span>
                  <button className="light" onClick={() => setStatsFor(p.id)}>✎ Update numbers</button>
                </div>
              )}
            </div>
          ))}
        </details>
      )}
      {comingBack.length > 0 && (
        <details className="card evbank">
          <summary><h2>♻ Evergreen: {comingBack.length} coming back</h2><span className="chev" aria-hidden="true">›</span></summary>
          <p className="muted" style={{ margin: 0 }}>Your best posts, already on the calendar for their repost day with the same files and captions.</p>
          {comingBack.map((p) => (
            <PostCard key={p.id} p={p} onOpen={onOpen} showDate={`Repost ${dateLabel(p.scheduled_at, { month: "short", day: "numeric" })}`} />
          ))}
        </details>
      )}
    </>
  );
}
