"use client";

import { useState } from "react";
import { IDEA_KINDS, IdeaItem, ideaKindLabel, parseYmd, post } from "@/lib/client";
import VoiceButton from "./VoiceButton";

/** Brain dump: quick capture on top, then the loose list (not tied to the calendar). */
export default function BrainDumpTab({ ideas, onOpen, onAdded }: {
  ideas: IdeaItem[]; onOpen: (i: IdeaItem) => void; onAdded: (i: IdeaItem) => void;
}) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState("note");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState("all");
  const [showDone, setShowDone] = useState(false);
  const [q, setQ] = useState("");

  async function add() {
    if (!text.trim()) return;
    setBusy(true); setErr("");
    try {
      const r = await post<{ idea: IdeaItem }>("/api/ideas", { body: text.trim(), kind });
      onAdded(r.idea); setText("");
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }

  const query = q.toLowerCase().trim();
  const list = ideas.filter((i) =>
    (filter === "all" || i.kind === filter) &&
    (showDone ? i.status === "done" : i.status !== "done") &&
    (!query || [i.title, i.body, i.links].join(" ").toLowerCase().includes(query)));
  const doneCount = ideas.filter((i) => i.status === "done").length;

  return (
    <>
      <p className="muted" style={{ marginTop: -4 }}>Long-form YouTube videos, blog posts, LinkedIn and loose ideas. Not on the calendar until you make a post from one.</p>
      <div className="card dumpbox">
        <textarea placeholder="Dump an idea… or tap Talk it out" value={text}
          onChange={(e) => setText(e.target.value)} />
        <VoiceButton onText={(t) => setText((cur) => (cur.trim() ? `${cur.trimEnd()}\n\n${t}` : t))} />
        <div className="chips" style={{ marginTop: 8 }}>
          {IDEA_KINDS.map((k) => (
            <button key={k.id} className={`pill ${kind === k.id ? "on" : ""}`} onClick={() => setKind(k.id)}>{k.label}</button>
          ))}
        </div>
        <button style={{ width: "100%", marginTop: 10 }} disabled={busy || !text.trim()} onClick={add}>{busy ? "Saving…" : "Save to brain dump"}</button>
        {err && <p className="err">{err}</p>}
      </div>

      <div className="chips">
        <button className={`pill ${filter === "all" ? "on" : ""}`} onClick={() => setFilter("all")}>All</button>
        {IDEA_KINDS.map((k) => (
          <button key={k.id} className={`pill ${filter === k.id ? "on" : ""}`} onClick={() => setFilter(k.id)}>{k.short}</button>
        ))}
      </div>
      <div className="row tight" style={{ marginTop: 10 }}>
        <input type="text" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg grow0">
          <button className={!showDone ? "on" : ""} onClick={() => setShowDone(false)}>Open</button>
          <button className={showDone ? "on" : ""} onClick={() => setShowDone(true)}>Done{doneCount ? ` ${doneCount}` : ""}</button>
        </div>
      </div>

      {list.map((i) => <IdeaCard key={i.id} i={i} onOpen={onOpen} />)}
      {!list.length && (
        <div className="card" style={{ marginTop: 10 }}>
          <p className="muted" style={{ margin: 0 }}>
            {ideas.length ? "Nothing here with these filters." : "Nothing yet. Type an idea above, or ask Claude in any chat to save a script or draft to your brain dump."}
          </p>
        </div>
      )}
    </>
  );
}

export function IdeaCard({ i, onOpen }: { i: IdeaItem; onOpen: (i: IdeaItem) => void }) {
  const preview = i.body.replace(/\s+/g, " ").trim();
  const firstLine = i.body.trim().split("\n")[0].trim();
  return (
    <button className="ideacard" onClick={() => onOpen(i)}>
      <div className="pc-meta">
        <span className={`tag k-${i.kind}`}>{ideaKindLabel(i.kind)}</span>
        <span className={`chip i-${i.status}`}>{i.status === "new" ? "New" : i.status === "drafting" ? "Drafting" : "Done"}</span>
        {i.target_date && <span>{parseYmd(i.target_date).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</span>}
      </div>
      <div className="pc-title">{i.title || <span className="muted">Untitled</span>}</div>
      {preview && preview !== firstLine && <div className="ideaprev">{preview.slice(0, 220)}</div>}
      {(i.files.length > 0 || i.post_ids.length > 0) && (
        <div className="pc-meta">
          {i.files.length > 0 && <span>{i.files.length} file{i.files.length > 1 ? "s" : ""}</span>}
          {i.post_ids.length > 0 && <span>{i.post_ids.length} post{i.post_ids.length > 1 ? "s" : ""} made</span>}
        </div>
      )}
    </button>
  );
}
