"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { dateLabel, post, PostItem } from "@/lib/client";
import PostCard, { StatusChip, Thumb } from "./PostCard";

/**
 * Instagram-style 3-column preview, newest at top left, like a profile.
 * Long-press (phone) or drag (mouse) a planned post to move it. The dates stay
 * where they are; posts swap into them. Posted posts stay put.
 */
export default function GridTab({ posts, onOpen, onChanged }: {
  posts: PostItem[]; onOpen: (p: PostItem) => void; onChanged: () => Promise<void> | void;
}) {
  const ig = useMemo(() => posts.filter((p) => p.platforms.includes("instagram") && p.kind !== "story"), [posts]);
  const dated = useMemo(
    () => ig.filter((p) => p.scheduled_at).sort((a, b) => (a.scheduled_at! < b.scheduled_at! ? 1 : -1)),
    [ig],
  );
  const undated = ig.filter((p) => !p.scheduled_at);
  const movable = (p: PostItem) => p.status !== "posted";

  // Live order of the movable posts while dragging (null = use saved order).
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const st = useRef({ timer: 0 as any, startX: 0, startY: 0, id: null as string | null, dragging: false, moved: false, order: null as string[] | null, endedAt: 0 });

  const baseMovable = dated.filter(movable).map((p) => p.id);
  const shown: PostItem[] = useMemo(() => {
    if (!order) return dated;
    const byId = new Map(dated.map((p) => [p.id, p]));
    const queue = order.map((id) => byId.get(id)!).filter(Boolean);
    return dated.map((p) => (movable(p) ? queue.shift()! : p));
  }, [dated, order]);

  function hoverAt(x: number, y: number) {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-id]");
    const target = el?.dataset.id; const s = st.current;
    if (!target || !s.id || target === s.id || !s.order || !s.order.includes(target)) return;
    const next = s.order.filter((id) => id !== s.id);
    next.splice(s.order.indexOf(target), 0, s.id);
    s.order = next; s.moved = true; setOrder(next);
  }

  function begin(id: string) {
    const s = st.current;
    s.dragging = true; s.moved = false; s.order = [...baseMovable];
    setDragId(id); setOrder(s.order);
    try { navigator.vibrate?.(15); } catch {}
  }

  async function finish() {
    const s = st.current;
    clearTimeout(s.timer);
    const was = s.dragging, moved = s.moved, finalOrder = s.order;
    s.dragging = false; s.id = null; setDragId(null);
    if (!was) return;
    s.endedAt = Date.now();
    if (!moved || !finalOrder || finalOrder.join() === baseMovable.join()) { setOrder(null); return; }
    setSaving(true); setErr("");
    try { await post("/api/posts/reorder", { ids: finalOrder }); await onChanged(); }
    catch (e: any) { setErr(e.message); }
    finally { setOrder(null); setSaving(false); }
  }

  // Touch: hold ~0.3 s to pick up, so normal swipes still scroll the page.
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const s = st.current;
    const onStart = (e: TouchEvent) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-id]");
      if (!cell || cell.dataset.movable !== "1" || e.touches.length > 1) return;
      const t = e.touches[0];
      s.id = cell.dataset.id!; s.startX = t.clientX; s.startY = t.clientY;
      clearTimeout(s.timer);
      s.timer = setTimeout(() => begin(cell.dataset.id!), 300);
    };
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (s.dragging) { e.preventDefault(); hoverAt(t.clientX, t.clientY); return; }
      if (Math.hypot(t.clientX - s.startX, t.clientY - s.startY) > 10) { clearTimeout(s.timer); s.id = null; }
    };
    const onEnd = (e: TouchEvent) => { if (s.dragging) e.preventDefault(); clearTimeout(s.timer); finish(); };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: false });
    el.addEventListener("touchcancel", onEnd, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  });

  // Mouse (computer): press and move.
  function onMouseDown(e: React.MouseEvent, p: PostItem) {
    if (!movable(p) || e.button !== 0) return;
    const s = st.current; s.id = p.id; s.startX = e.clientX; s.startY = e.clientY;
    const mm = (ev: MouseEvent) => {
      if (!s.dragging && Math.hypot(ev.clientX - s.startX, ev.clientY - s.startY) > 6) begin(p.id);
      if (s.dragging) hoverAt(ev.clientX, ev.clientY);
    };
    const mu = () => { window.removeEventListener("mousemove", mm); window.removeEventListener("mouseup", mu); finish(); };
    window.addEventListener("mousemove", mm); window.addEventListener("mouseup", mu);
  }

  function click(p: PostItem) {
    // A drag ends with a click event; don't open the post then.
    if (Date.now() - st.current.endedAt < 500) return;
    onOpen(p);
  }

  return (
    <>
      <p className="muted">How your feed will look, newest first. {baseMovable.length > 1 ? "Press and hold a planned post, then drag it to a new spot. The dates stay put and the posts swap into them." : ""}</p>
      {saving && <p className="muted">Saving new order…</p>}
      {err && <p className="err">{err}</p>}
      <div ref={wrap} className={`iggrid ${dragId ? "dragging" : ""}`}>
        {shown.map((p, i) => (
          <div
            key={p.id}
            data-id={p.id}
            data-movable={movable(p) ? "1" : "0"}
            className={`cell ${p.id === dragId ? "lifted" : ""} ${p.status === "posted" ? "posted" : ""}`}
            onMouseDown={(e) => onMouseDown(e, p)}
            onClick={() => click(p)}
            onContextMenu={(e) => e.preventDefault()}
            role="button"
            aria-label={`${p.title || "Untitled"}, ${dateLabel(dated[i]?.scheduled_at ?? p.scheduled_at)}`}
          >
            <Thumb p={p} className="cthumb" />
            {/* While dragging, each cell shows the date of its slot, not of the post. */}
            <span className="cdate">{dateLabel(order ? dated[i].scheduled_at : p.scheduled_at, { month: "short", day: "numeric" })}</span>
            {p.status !== "posted" && <span className="cstatus"><StatusChip s={p.status} /></span>}
          </div>
        ))}
      </div>
      {!dated.length && <p className="muted">No Instagram posts with a date yet. Give a post a date and tick Instagram to see it here.</p>}
      {undated.length > 0 && (
        <section className="day">
          <div className="dayhead"><span>Instagram posts with no date</span></div>
          <p className="muted">Give these a date to put them on the grid.</p>
          {undated.map((p) => <PostCard key={p.id} p={p} onOpen={onOpen} />)}
        </section>
      )}
    </>
  );
}
