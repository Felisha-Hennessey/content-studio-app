"use client";

import { PLATFORMS, PostItem, STATUSES, thumbOf, timeLabel } from "@/lib/client";

export function Thumb({ p, className = "thumb" }: { p: PostItem; className?: string }) {
  const t = thumbOf(p);
  return (
    <div className={className}>
      {t.img && <img src={t.img} alt="" draggable={false} loading="lazy" />}
      {!t.img && t.video && <video src={`${t.video}#t=0.1`} muted playsInline preload="metadata" />}
      {!t.img && !t.video && <span>{p.kind === "carousel" ? "▦" : p.kind === "story" ? "◫" : p.kind === "image" ? "▢" : "▶"}</span>}
      {p.media.length > 1 && <i className="multi">{p.media.length}</i>}
    </div>
  );
}

export function StatusChip({ s }: { s: string }) {
  return <span className={`chip s-${s}`}>{STATUSES.find((x) => x.id === s)?.label || s}</span>;
}

export default function PostCard({ p, onOpen, showDate }: { p: PostItem; onOpen: (p: PostItem) => void; showDate?: string }) {
  return (
    <button className="postcard" onClick={() => onOpen(p)}>
      <Thumb p={p} />
      <div className="pc-body">
        <div className="pc-title">{p.title || <span className="muted">Untitled</span>}</div>
        <div className="pc-meta">
          {showDate && <span>{showDate}</span>}
          {timeLabel(p.scheduled_at) && <span>{timeLabel(p.scheduled_at)}</span>}
          <StatusChip s={p.status} />
        </div>
        <div className="pc-meta">
          {p.series && <span className="tag">{p.series}</span>}
          <span className="plats">{p.platforms.map((x) => PLATFORMS.find((y) => y.id === x)?.short).join(" · ")}</span>
        </div>
      </div>
    </button>
  );
}
