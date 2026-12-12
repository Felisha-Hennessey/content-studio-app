"use client";

import { useEffect, useState } from "react";
import { api, dateLabel, human, isVideo, MediaItem, PLATFORMS, PostItem, timeLabel, ymd } from "@/lib/client";
import { canShareFiles, copyText, downloadDirect, downloadFiles, isAndroid, isIOS, loadFiles, shareFiles, SHARE_MAX } from "@/lib/save";
import { StatusChip } from "./PostCard";
import type { Info } from "@/lib/evergreen";
import { ResultsBlock } from "./Results";

const CAPTIONS: { id: string; label: string; platform: string; noTags?: boolean }[] = [
  { id: "instagram", label: "Instagram", platform: "instagram" },
  { id: "tiktok", label: "TikTok", platform: "tiktok" },
  { id: "facebook", label: "Facebook", platform: "facebook" },
  { id: "youtube", label: "YouTube description", platform: "youtube" },
  { id: "shorts", label: "YouTube Shorts", platform: "youtube", noTags: true },
  { id: "linkedin", label: "LinkedIn", platform: "linkedin" },
];

/** Caption plus the post's hashtags, unless they're already in it. */
function withTags(caption: string, tags: string, noTags?: boolean) {
  const t = tags.trim();
  if (noTags || !t) return caption;
  const first = t.split(/\s+/)[0];
  if (first && caption.includes(first)) return caption;
  return caption.trim() ? `${caption.trimEnd()}\n\n${t}` : t;
}

/**
 * Post-ready mode: everything needed to post by hand from the phone.
 * Save the media to the phone, copy each caption, then mark it posted.
 */
export default function PostReady({ p, info, onSaved, onRepost, onEdit, onClose }: {
  p: PostItem; info?: Info; onSaved: (p: PostItem) => void; onRepost: (orig: PostItem, copy: PostItem) => void; onEdit: () => void; onClose: () => void;
}) {
  const ios = isIOS();
  const android = isAndroid();
  const [files, setFiles] = useState<File[] | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [needTap, setNeedTap] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  const media = p.media;
  const total = media.reduce((a, m) => a + (m.size || 0), 0);
  const tooBigForSheet = total > SHARE_MAX;
  const many = media.length > 1;
  const what = media.length === 0 ? "" : many ? `${media.length} files` : isVideo(media[0]) ? "video" : "picture";

  async function getFiles(): Promise<File[]> {
    if (files) return files;
    setPct(0);
    try {
      const f = await loadFiles(media, setPct);
      setFiles(f);
      return f;
    } finally { setPct(null); }
  }

  async function toPhotos() {
    setErr(""); setMsg(""); setNeedTap(false);
    try {
      const f = await getFiles();
      if (!canShareFiles(f)) throw new Error("This browser can't hand files to Photos. Use Download below instead.");
      const r = await shareFiles(f);
      if (r === "needs-tap") setNeedTap(true);
      else if (r === "shared") setMsg(many ? `If you tapped Save ${media.length} Items, they're in Photos, in order.` : "If you tapped Save Video / Save Image, it's in Photos.");
    } catch (e: any) { setErr(`Couldn't load it: ${e.message || e}`); }
  }

  async function toDownloads() {
    setErr(""); setMsg("");
    try {
      if (media.length === 1 && isVideo(media[0])) {
        await downloadDirect(media[0]);
        setMsg(android ? "Downloading. Watch the notification bar; when it's done the video is in Gallery (Download album)." : "Downloading.");
        return;
      }
      if (tooBigForSheet) {
        for (const m of media) { await downloadDirect(m); await new Promise((r) => setTimeout(r, 1500)); }
      } else {
        await downloadFiles(await getFiles());
      }
      setMsg(android
        ? `Saved ${media.length} to your phone. They're in Gallery (Download album)${many ? ", numbered in carousel order" : ""}. If Chrome asks to allow multiple downloads, tap Allow.`
        : "Saved to your Downloads folder.");
    } catch (e: any) { setErr(`Couldn't save it: ${e.message || e}`); }
  }

  async function shareToApp() {
    setErr(""); setMsg("");
    try {
      const f = await getFiles();
      if (!canShareFiles(f)) throw new Error("This browser can't share files.");
      const r = await shareFiles(f);
      if (r === "needs-tap") setNeedTap(true);
    } catch (e: any) { setErr(e.message || String(e)); }
  }

  async function saveOne(m: MediaItem) {
    setErr(""); setMsg("");
    try {
      if (ios && m.size <= SHARE_MAX) {
        const f = await loadFiles([m], setPct); setPct(null);
        const r = await shareFiles(f);
        if (r === "needs-tap") { setFiles(f); setNeedTap(true); }
      } else await downloadDirect(m);
    } catch (e: any) { setPct(null); setErr(e.message || String(e)); }
  }

  async function copy(id: string, text: string) {
    const ok = await copyText(text);
    if (ok) setCopied((c) => ({ ...c, [id]: true }));
    else setErr("Couldn't copy. Press and hold the caption text to copy it instead.");
  }

  async function setStatus(status: string) {
    setBusy(true); setErr("");
    try {
      const body: any = { status };
      if (status === "posted" && !p.scheduled_at) body.scheduled_at = ymd(new Date());
      onSaved((await api<{ post: PostItem }>("PATCH", `/api/posts/${p.id}`, body)).post);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }

  const caps = CAPTIONS.filter((c) => p.platforms.includes(c.platform));
  const loading = pct !== null;
  const posted = p.status === "posted";

  return (
    <div className="sheet" role="dialog" aria-label="Ready to post">
      <div className="sheetbar">
        <button className="light" onClick={onClose}>‹ Back</button>
        <button className="light" onClick={onEdit}>Edit post</button>
      </div>
      <div className="sheetbody">
        <h2 className="rp-title">{p.title || "Untitled"}</h2>
        <div className="pc-meta">
          <span>{dateLabel(p.scheduled_at)}{timeLabel(p.scheduled_at) ? `, ${timeLabel(p.scheduled_at)}` : ""}</span>
          <StatusChip s={p.status} />
          <span className="plats">{p.platforms.map((x) => PLATFORMS.find((y) => y.id === x)?.label).join(" · ")}</span>
        </div>
        {err && <p className="err">{err}</p>}

        <div className="rp-step"><b>1</b> Save to your phone</div>
        {media.length === 0 ? (
          <p className="muted">No files on this post yet. Tap Edit post to add them.</p>
        ) : (
          <>
            <div className="mediastrip">
              {media.map((m, i) => (
                <div key={m.id} className="mitem">
                  <div className="mthumb2">
                    {m.thumb_url ? <img src={m.thumb_url} alt="" /> : isVideo(m) ? <video src={`${m.url}#t=0.1`} muted playsInline preload="metadata" /> : <img src={m.url} alt="" />}
                    {isVideo(m) && <i className="play">▶</i>}
                    {many && <i className="multi">{i + 1}</i>}
                  </div>
                  {many && <button className="light small" style={{ width: "100%", marginTop: 4 }} disabled={loading} onClick={() => saveOne(m)}>Save this one</button>}
                </div>
              ))}
            </div>

            {loading && (
              <>
                <div className="bar"><div style={{ width: `${pct}%` }} /></div>
                <p className="muted">Loading {human(total)}… keep this screen open</p>
              </>
            )}

            {needTap ? (
              <button className="big" onClick={async () => {
                setNeedTap(false);
                try {
                  const r = await shareFiles(files!);
                  if (r === "shared") setMsg(ios ? "If you tapped Save, it's in Photos." : "Done.");
                } catch (e: any) { setErr(e.message); }
              }}>{ios ? "Tap to save to Photos" : "Tap to share"}</button>
            ) : ios && !tooBigForSheet ? (
              <button className="big" disabled={loading} onClick={toPhotos}>Save {what} to Photos</button>
            ) : (
              <button className="big" disabled={loading} onClick={toDownloads}>Save {what} to phone</button>
            )}

            {ios && !tooBigForSheet && <p className="muted">In the menu that opens, tap <b>{many ? `Save ${media.length} Items` : isVideo(media[0]) ? "Save Video" : "Save Image"}</b>.</p>}
            {ios && tooBigForSheet && <p className="muted">Too big for Photos in one step. It saves to the Files app; open it there, tap Share, then Save Video.</p>}
            {!ios && canShareFilesHint() && (
              <button className="light" style={{ width: "100%", marginTop: 8 }} disabled={loading || tooBigForSheet} onClick={shareToApp}>Share straight to an app (Instagram, TikTok…)</button>
            )}
            {msg && <p className="ok">{msg}</p>}
          </>
        )}

        <div className="rp-step"><b>2</b> Copy the caption</div>
        {caps.length === 0 && <p className="muted">No platforms picked. Tap Edit post to choose them.</p>}
        {caps.map((c) => {
          const raw = p.captions[c.id] || "";
          if (!raw.trim() && c.id === "shorts") return null;
          const text = withTags(raw, p.hashtags, c.noTags);
          const tagsAdded = text !== raw && !!raw.trim();
          return (
            <div key={c.id} className="rp-cap">
              <div className="caphead">
                <span className="lbl">{c.label}</span>
                <button className={copied[c.id] ? "small done" : "small"} disabled={!text.trim()} onClick={() => copy(c.id, text)}>
                  {copied[c.id] ? "Copied ✓" : "Copy"}
                </button>
              </div>
              {raw.trim() ? (
                <div className="rp-text">{raw}{tagsAdded && <span className="muted"><br /><br />+ hashtags</span>}</div>
              ) : (
                <p className="muted">No {c.label} caption yet{p.hashtags.trim() ? " (Copy gives just the hashtags)" : ""}.</p>
              )}
            </div>
          );
        })}
        {p.hashtags.trim() && (
          <div className="rp-cap">
            <div className="caphead">
              <span className="lbl">Hashtags only</span>
              <button className={copied.tags ? "small done" : "small"} onClick={() => copy("tags", p.hashtags.trim())}>{copied.tags ? "Copied ✓" : "Copy"}</button>
            </div>
          </div>
        )}

        <div className="rp-step"><b>3</b> Post it, then come back</div>
        {posted ? (
          <div className="row">
            <button className="big posted" disabled>Posted ✓</button>
            <button className="light grow0" disabled={busy} onClick={() => setStatus("ready")}>Undo</button>
          </div>
        ) : (
          <button className="big go" disabled={busy} onClick={() => setStatus("posted")}>Mark as posted</button>
        )}
        {posted && p.kind !== "story" && (
          <>
            <div className="rp-step"><b>4</b> A week later: how did it do?</div>
            <ResultsBlock p={p} info={info} onSaved={onSaved} onRepost={onRepost} />
          </>
        )}
      </div>
    </div>
  );
}

function canShareFilesHint() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function" && isAndroid();
}
