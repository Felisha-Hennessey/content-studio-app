"use client";
// Quick stats and evergreen (repost) controls for a posted post.

import { useState } from "react";
import { dateLabel, noteScheduled, post, PostItem } from "@/lib/client";
import { Info, STAT_FIELDS } from "@/lib/evergreen";

export const CLAUDE_HINT = "Or send Claude a screenshot of the post’s Insights and say “add these stats to my studio”.";

const fmt = (n: number | null | undefined) =>
  n === null || n === undefined ? "–" : new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Five number boxes: views, likes, comments, saves, shares. Filled in with the saved numbers, so they can be updated as a post keeps growing. */
export function StatsForm({ p, onSaved, onSkip, onCancel, hint = true }: {
  p: PostItem; onSaved: (p: PostItem) => void; onSkip?: () => void; onCancel?: () => void; hint?: boolean;
}) {
  const s = p.stats;
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries(STAT_FIELDS.map((f) => [f.id, s?.[f.id] === null || s?.[f.id] === undefined ? "" : String(s[f.id])])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const any = STAT_FIELDS.some((f) => vals[f.id].trim());
  const updating = !!s?.stats_at;

  async function save() {
    setBusy(true); setErr("");
    try {
      const body: Record<string, string | null> = {};
      for (const f of STAT_FIELDS) body[f.id] = vals[f.id].trim() || null;
      onSaved(noteScheduled(await post<{ post: PostItem; scheduled?: PostItem[] }>(`/api/posts/${p.id}/stats`, body)).post);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="statsform">
      <div className="statgrid">
        {STAT_FIELDS.map((f) => (
          <label key={f.id}>
            <span className="lbl">{f.label}</span>
            <input type="text" inputMode="numeric" pattern="[0-9,]*" autoComplete="off" placeholder="0" value={vals[f.id]}
              onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.value.replace(/[^\d,]/g, "") }))} />
          </label>
        ))}
      </div>
      {err && <p className="err">{err}</p>}
      <div className="row tight">
        <button disabled={busy || !any} onClick={save}>{busy ? "Saving…" : updating ? "Save new numbers" : "Save numbers"}</button>
        {onSkip && <button className="light" disabled={busy} onClick={onSkip}>Skip this one</button>}
        {onCancel && <button className="light" disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
      {hint && <p className="muted small-note">{updating ? "Type over any number that’s grown. Your best posts re-rank when you save." : "Leave a box empty if Instagram doesn’t show it."} {CLAUDE_HINT}</p>}
    </div>
  );
}

/** The results card inside a posted post: numbers, evergreen choice, repost date. */
export function ResultsBlock({ p, info, onSaved, onRepost }: {
  p: PostItem; info: Info | undefined; onSaved: (p: PostItem) => void; onRepost?: (orig: PostItem, copy: PostItem) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (p.status !== "posted" || p.kind === "story") return null;
  const s = p.stats;
  const has = !!s?.stats_at;
  const pick = s?.evergreen || "";

  async function send(body: Record<string, unknown>) {
    setBusy(true); setErr("");
    try {
      const r = noteScheduled(await post<{ post: PostItem; repost?: PostItem; scheduled?: PostItem[] }>(`/api/posts/${p.id}/stats`, body));
      onSaved(r.post);
      if (r.repost) onRepost?.(r.post, r.repost);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="results">
      {has && !editing ? (
        <>
          <div className="statline">
            {STAT_FIELDS.map((f) => <div key={f.id}><b>{fmt(s?.[f.id])}</b><span>{f.label}</span></div>)}
          </div>
          <div className="row tight statupd">
            <button className="light" onClick={() => setEditing(true)}>✎ Update numbers</button>
            {s?.stats_at && <span className="muted">Last updated {new Date(s.stats_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>}
          </div>
        </>
      ) : (
        <>
          {!has && info && !info.needs_stats && <p className="muted">Add its numbers about a week after posting, once they’ve settled.</p>}
          <StatsForm p={p} onSaved={(x) => { setEditing(false); onSaved(x); }} onCancel={has ? () => setEditing(false) : undefined} />
        </>
      )}

      <label className="lbl">Evergreen (post it again later)</label>
      <div className="seg wide">
        {([["", "Auto"], ["yes", "Yes"], ["no", "No"]] as const).map(([v, label]) => (
          <button key={v} className={pick === v ? "on" : ""} disabled={busy} onClick={() => send({ evergreen: v || "auto" })}>{label}</button>
        ))}
      </div>
      {info?.top ? (
        s?.repost_state === "reposted" ? (
          info.repost_card && info.repost_card.status !== "posted"
            ? <p className="ok">♻ Evergreen{info.why === "numbers" ? " (one of your best)" : ""}. Its repost is on your calendar {info.repost_card.on ? `for ${dateLabel(info.repost_card.on)}` : "(no date yet)"}, with the same files and captions. Freshen the hook before it goes out.</p>
            : <p className="ok">♻ Already reposted.</p>
        )
          : s?.repost_state === "skipped" ? <p className="muted">♻ Evergreen, but you skipped the repost. <button className="linkish" onClick={() => send({ repost: "undo" })}>Bring it back</button></p>
          : <p className="ok">♻ Evergreen{info.why === "numbers" ? " (one of your best)" : ""}. Comes back to repost {info.due ? "now, on the To post tab" : `on ${dateLabel(info.repost_on)}`}.</p>
      ) : s?.repost_state === "reposted" && info?.repost_card && info.repost_card.status !== "posted" ? (
        <p className="muted">Its repost card is still on your calendar{info.repost_card.on ? ` for ${dateLabel(info.repost_card.on)}` : ""}. Delete that card if you don’t want to post it again.</p>
      ) : pick === "" ? (
        <p className="muted">Auto: your best posts get picked once 3 or more have numbers. Saves and shares count most.</p>
      ) : null}
      {err && <p className="err">{err}</p>}
    </div>
  );
}
