"use client";

import { dateLabel, IdeaItem, PostItem, ymd } from "@/lib/client";
import PostCard from "./PostCard";

/** What needs posting: late, today, the next 7 days, and ready posts with no date. */
export default function ToPostTab({ posts, ideas, onOpen }: { posts: PostItem[]; ideas: IdeaItem[] | null; onOpen: (p: PostItem) => void }) {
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
      {section("Today", todays, false)}
      {section("Late", late, true, "Planned for an earlier day and not marked posted yet.")}
      {section("Next 7 days", soon, true)}
      {section("Ready, no date yet", undated, false)}
      {nothing && <div className="card"><p className="muted" style={{ margin: 0 }}>Nothing to post this week. Plan posts in Calendar.</p></div>}
      {section("Posted today", postedToday, false)}
    </>
  );
}
