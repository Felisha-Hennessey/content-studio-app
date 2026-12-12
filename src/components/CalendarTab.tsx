"use client";

import { useMemo, useState } from "react";
import { dateLabel, PostItem, ymd } from "@/lib/client";
import PostCard, { Thumb } from "./PostCard";

type View = "week" | "month";

function startOfWeek(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - x.getDay()); // weeks start on Sunday
  return x;
}
function addDays(d: Date, n: number) {
  const x = new Date(d); x.setDate(x.getDate() + n); return x;
}

export default function CalendarTab({ posts, onOpen, onNew }: {
  posts: PostItem[]; onOpen: (p: PostItem) => void; onNew: (day: string) => void;
}) {
  const [view, setView] = useState<View>(() => (typeof localStorage !== "undefined" && localStorage.getItem("cs-cal-view") === "month" ? "month" : "week"));
  const [anchor, setAnchor] = useState(() => new Date());
  const [picked, setPicked] = useState<string>(() => ymd(new Date()));
  const today = ymd(new Date());

  const byDay = useMemo(() => {
    const m = new Map<string, PostItem[]>();
    for (const p of posts) {
      if (!p.scheduled_at) continue;
      const k = p.scheduled_at.slice(0, 10);
      m.set(k, [...(m.get(k) || []), p]);
    }
    for (const list of m.values()) list.sort((a, b) => (a.scheduled_at! < b.scheduled_at! ? -1 : 1));
    return m;
  }, [posts]);
  const undated = posts.filter((p) => !p.scheduled_at);

  function setV(v: View) { setView(v); try { localStorage.setItem("cs-cal-view", v); } catch {} }
  function move(n: number) {
    if (view === "week") setAnchor(addDays(anchor, 7 * n));
    else setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + n, 1));
  }

  const weekStart = startOfWeek(anchor);
  const heading = view === "week"
    ? `${weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${addDays(weekStart, 6).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
    : anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  return (
    <>
      <div className="calbar">
        <div className="seg">
          <button className={view === "week" ? "on" : ""} onClick={() => setV("week")}>Week</button>
          <button className={view === "month" ? "on" : ""} onClick={() => setV("month")}>Month</button>
        </div>
        <div className="calnav">
          <button className="light" aria-label="Previous" onClick={() => move(-1)}>‹</button>
          <button className="light" onClick={() => { setAnchor(new Date()); setPicked(today); }}>Today</button>
          <button className="light" aria-label="Next" onClick={() => move(1)}>›</button>
        </div>
      </div>
      <h2 className="calhead">{heading}</h2>

      {view === "week" && (
        <div className="week">
          {Array.from({ length: 7 }, (_, i) => {
            const d = addDays(weekStart, i); const k = ymd(d); const list = byDay.get(k) || [];
            return (
              <section key={k} className={`day ${k === today ? "today" : ""}`}>
                <div className="dayhead">
                  <span>{d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</span>
                  <button className="add" aria-label={`Add post on ${k}`} onClick={() => onNew(k)}>+</button>
                </div>
                {list.map((p) => <PostCard key={p.id} p={p} onOpen={onOpen} />)}
              </section>
            );
          })}
        </div>
      )}

      {view === "month" && (
        <MonthGrid anchor={anchor} byDay={byDay} today={today} picked={picked} onPick={setPicked} />
      )}
      {view === "month" && (
        <section className="day">
          <div className="dayhead">
            <span>{dateLabel(picked, { weekday: "long", month: "long", day: "numeric" })}</span>
            <button className="add" aria-label="Add post on this day" onClick={() => onNew(picked)}>+</button>
          </div>
          {(byDay.get(picked) || []).map((p) => <PostCard key={p.id} p={p} onOpen={onOpen} />)}
          {!(byDay.get(picked) || []).length && <p className="muted">Nothing planned. Tap + to add a post.</p>}
        </section>
      )}

      <section className="day">
        <div className="dayhead"><span>No date yet</span></div>
        {undated.map((p) => <PostCard key={p.id} p={p} onOpen={onOpen} />)}
        {!undated.length && <p className="muted">Ideas without a date show up here.</p>}
      </section>
    </>
  );
}

function MonthGrid({ anchor, byDay, today, picked, onPick }: {
  anchor: Date; byDay: Map<string, PostItem[]>; today: string; picked: string; onPick: (k: string) => void;
}) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = startOfWeek(first);
  const weeks = Math.ceil((first.getDay() + new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate()) / 7);
  return (
    <div className="month">
      {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <div key={i} className="dow">{d}</div>)}
      {Array.from({ length: weeks * 7 }, (_, i) => {
        const d = addDays(start, i); const k = ymd(d); const list = byDay.get(k) || [];
        const out = d.getMonth() !== anchor.getMonth();
        const pic = list.find((p) => p.cover_url || p.media.length) || list[0];
        return (
          <button key={k} className={`mday ${out ? "out" : ""} ${k === today ? "today" : ""} ${k === picked ? "picked" : ""}`} onClick={() => onPick(k)}>
            <span className="num">{d.getDate()}</span>
            {pic && <Thumb p={pic} className="mthumb" />}
            {list.length > 1 && <span className="more">+{list.length - 1}</span>}
            <span className="dots">{list.slice(0, 4).map((p) => <i key={p.id} className={`dot s-${p.status}`} />)}</span>
          </button>
        );
      })}
    </div>
  );
}

