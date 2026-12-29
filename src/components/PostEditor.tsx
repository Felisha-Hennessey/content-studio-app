"use client";

import { useEffect, useRef, useState } from "react";
import { api, deviceWord, human, isVideo, MediaItem, PLATFORMS, post, PostItem, STATUSES, uploadThumb, uploadToStorage } from "@/lib/client";
import type { FileRow } from "./FilesTab";
import type { Info } from "@/lib/evergreen";
import { ResultsBlock } from "./Results";

type Form = {
  title: string; kind: string; status: string; series: string; platforms: string[];
  date: string; time: string; captions: Record<string, string>;
  hashtags: string; onscreen_text: string; notes: string;
};

const CAPTIONS: { id: string; label: string; platform: string; max?: number }[] = [
  { id: "instagram", label: "Instagram caption", platform: "instagram" },
  { id: "tiktok", label: "TikTok caption", platform: "tiktok" },
  { id: "facebook", label: "Facebook caption", platform: "facebook" },
  { id: "youtube", label: "YouTube description", platform: "youtube" },
  { id: "shorts", label: "YouTube Shorts caption", platform: "youtube", max: 100 },
  { id: "linkedin", label: "LinkedIn caption", platform: "linkedin" },
];

function toForm(p: PostItem | undefined, newOn: string | null): Form {
  const s = p?.scheduled_at || newOn || "";
  return {
    title: p?.title || "", kind: p?.kind || "video", status: p?.status || "idea", series: p?.series || "",
    platforms: p?.platforms || ["instagram"], date: s.slice(0, 10), time: s.slice(11, 16),
    captions: p?.captions || {}, hashtags: p?.hashtags || "", onscreen_text: p?.onscreen_text || "", notes: p?.notes || "",
  };
}
function toBody(f: Form) {
  const { date, time, ...rest } = f;
  return { ...rest, scheduled_at: date ? (time ? `${date}T${time}` : date) : null };
}

export default function PostEditor({ initial, info, onRepost, newOn, startFiles, seriesList, onCreated, onSaved, onDeleted, onClose, onReady }: {
  initial?: PostItem; info?: Info; onRepost: (orig: PostItem, copy: PostItem) => void;
  newOn: string | null; startFiles?: File[]; seriesList: string[]; onReady: (id: string) => void;
  onCreated: (p: PostItem) => void; onSaved: (p: PostItem) => void; onDeleted: (id: string) => void; onClose: () => void;
}) {
  const [form, setForm] = useState<Form>(() => toForm(initial, newOn));
  const [p, setP] = useState<PostItem | undefined>(initial);
  const [saveState, setSaveState] = useState<"" | "saving" | "saved" | "error">("");
  const [err, setErr] = useState("");
  const [upload, setUpload] = useState("");
  const [picker, setPicker] = useState(false);

  const idRef = useRef<string | undefined>(initial?.id);
  const formRef = useRef(form); formRef.current = form;
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<any>(0);
  const dirty = useRef(false);

  // Started from "From photos" or a share from Gallery: upload those files right away.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !startFiles?.length) return;
    started.current = true;
    addFromDevice(startFiles);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Lock the page behind the editor so only the editor scrolls.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  function gotPost(np: PostItem) {
    setP(np);
    if (!idRef.current) { idRef.current = np.id; onCreated(np); } else onSaved(np);
  }

  /** Save the form (creating the post the first time). Saves run one at a time. */
  function save(): Promise<string> {
    clearTimeout(timer.current);
    const run = chain.current.then(async () => {
      if (idRef.current && !dirty.current) return idRef.current;
      dirty.current = false;
      setSaveState("saving");
      try {
        const body = toBody(formRef.current);
        const r = idRef.current
          ? await api<{ post: PostItem }>("PATCH", `/api/posts/${idRef.current}`, body)
          : await post<{ post: PostItem }>("/api/posts", body);
        gotPost(r.post); setSaveState("saved"); setErr("");
        return r.post.id;
      } catch (e: any) {
        dirty.current = true; setSaveState("error"); setErr(e.message); throw e;
      }
    });
    chain.current = run.catch(() => {});
    return run as Promise<string>;
  }

  function change(patch: Partial<Form>) {
    setForm((f) => ({ ...f, ...patch }));
    dirty.current = true; setSaveState("");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save().catch(() => {}), 800);
  }

  async function close() {
    if (dirty.current) { try { await save(); } catch { if (!confirm("Couldn't save the last changes. Close anyway?")) return; } }
    onClose();
  }

  async function mediaOp(body: unknown) {
    const id = await save();
    const r = await post<{ post: PostItem }>(`/api/posts/${id}/media`, body);
    gotPost(r.post);
    return r.post;
  }

  /** After files are attached, make small previews for any that lack one. */
  async function fillThumbs(np: PostItem) {
    for (const m of np.media) {
      if (m.thumb_key) continue;
      const k = await uploadThumb(m.url, isVideo(m), m.name || "file");
      if (k) { try { await mediaOp({ thumb: { id: m.id, key: k } }); } catch {} }
    }
  }

  function kindFor(media: { type: string; name: string }[]) {
    if (formRef.current.kind === "story") return "story";
    if (media.length > 1) return "carousel";
    return media[0] && !isVideo(media[0]) ? "image" : "video";
  }

  async function addFromDevice(files: FileList | File[]) {
    const list = [...files]; setErr("");
    const all = list.reduce((a, f) => a + f.size, 0); let before = 0;
    let wake: any = null;
    try { wake = await (navigator as any).wakeLock?.request("screen"); } catch {}
    try {
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        const label = list.length > 1 ? `File ${i + 1} of ${list.length}` : f.name;
        const key = await uploadToStorage(f, {
          onProgress: (s, t) => setUpload(list.length > 1
            ? `${label} · ${Math.floor(((before + s) / all) * 100)}% of ${human(all)} in all`
            : `${label}: ${Math.floor((s / t) * 100)}% of ${human(t)}`),
        });
        before += f.size;
        setUpload(`${label}: making preview…`);
        const thumb = await uploadThumb(f, isVideo(f), f.name);
        const np = await mediaOp({ add: [{ key, name: f.name, size: f.size, type: f.type, thumb_key: thumb }] });
        const k = kindFor(np.media);
        if (k !== formRef.current.kind) change({ kind: k });
      }
      setUpload("");
    } catch (e: any) {
      setUpload(""); setErr(`${e.message || e}. Pick the same file again to resume.`);
    } finally { wake?.release?.().catch?.(() => {}); }
  }

  async function addFromLibrary(rows: FileRow[]) {
    setPicker(false); setErr("");
    try {
      const np = await mediaOp({ add: rows.map((r) => ({ key: r.key, name: r.name, size: r.size, type: guessType(r.name) })) });
      const k = kindFor(np.media);
      if (k !== formRef.current.kind) change({ kind: k });
      setUpload("Making previews…");
      await fillThumbs(np);
    } catch (e: any) { setErr(e.message); }
    finally { setUpload(""); }
  }

  async function moveMedia(m: MediaItem, dir: -1 | 1) {
    if (!p) return;
    const ids = p.media.map((x) => x.id); const i = ids.indexOf(m.id); const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try { await mediaOp({ order: ids }); } catch (e: any) { setErr(e.message); }
  }

  async function setCover(file: File) {
    setErr("");
    try {
      setUpload("Uploading cover…");
      const key = await uploadToStorage(file, { onProgress: (s, t) => setUpload(`Cover: ${Math.floor((s / t) * 100)}%`) });
      const thumb = await uploadThumb(file, false, file.name);
      const id = await save();
      gotPost((await api<{ post: PostItem }>("PATCH", `/api/posts/${id}`, { cover_key: key, cover_thumb_key: thumb })).post);
    } catch (e: any) { setErr(e.message); }
    finally { setUpload(""); }
  }

  async function removeCover() {
    if (!p) return;
    try { gotPost((await api<{ post: PostItem }>("PATCH", `/api/posts/${p.id}`, { cover_key: null, cover_thumb_key: null })).post); }
    catch (e: any) { setErr(e.message); }
  }

  async function del() {
    if (!idRef.current) { onClose(); return; }
    if (!confirm("Delete this post? Its files stay in Files.")) return;
    try { await api("DELETE", `/api/posts/${idRef.current}`); onDeleted(idRef.current); }
    catch (e: any) { setErr(e.message); }
  }

  const togglePlatform = (id: string) =>
    change({ platforms: form.platforms.includes(id) ? form.platforms.filter((x) => x !== id) : [...form.platforms, id] });

  return (
    <div className="sheet" role="dialog" aria-label="Post">
      <div className="sheetbar">
        <button className="light" onClick={close}>‹ Done</button>
        <span className="muted">{saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : saveState === "error" ? "Not saved" : ""}</span>
        {p && <button disabled={!!upload} onClick={async () => {
          try { const id = await save(); onReady(id); } catch {}
        }}>Post it ›</button>}
      </div>
      <div className="sheetbody">
        {err && <p className="err">{err}</p>}

        <input className="title-in" placeholder="Post title (for you)" value={form.title} onChange={(e) => change({ title: e.target.value })} />

        <label className="lbl">Status</label>
        <div className="seg wide">
          {STATUSES.map((s) => (
            <button key={s.id} className={form.status === s.id ? `on s-${s.id}` : ""} onClick={() => change({ status: s.id })}>{s.label}</button>
          ))}
        </div>

        {p && p.status === "posted" && form.status === "posted" && p.kind !== "story" && (
          <>
            <h3>Results</h3>
            <ResultsBlock p={p} info={info} onSaved={(x) => { setP(x); onSaved(x); }} onRepost={onRepost} />
          </>
        )}

        <label className="lbl">Posting date</label>
        <div className="row tight">
          <input type="date" value={form.date} onChange={(e) => change({ date: e.target.value })} />
          <input type="time" value={form.time} disabled={!form.date} onChange={(e) => change({ time: e.target.value })} />
          {form.date && <button className="light grow0" onClick={() => change({ date: "", time: "" })}>Clear</button>}
        </div>

        <label className="lbl">Platforms</label>
        <div className="chips">
          {PLATFORMS.map((x) => (
            <button key={x.id} className={`pill ${form.platforms.includes(x.id) ? "on" : ""}`} onClick={() => togglePlatform(x.id)}>{x.label}</button>
          ))}
        </div>

        <div className="row tight">
          <div>
            <label className="lbl">Type</label>
            <select value={form.kind} onChange={(e) => change({ kind: e.target.value })}>
              <option value="video">Video</option><option value="image">Image</option><option value="carousel">Carousel</option><option value="story">Story (storyboard)</option>
            </select>
          </div>
          <div>
            <label className="lbl">Series / pillar</label>
            <input list="series-list" value={form.series} placeholder="e.g. Market update" onChange={(e) => change({ series: e.target.value })} />
            <datalist id="series-list">{seriesList.map((s) => <option key={s} value={s} />)}</datalist>
          </div>
        </div>

        <h3>Media</h3>
        {p && p.media.length > 0 && (
          <div className="mediastrip">
            {p.media.map((m, i) => (
              <div key={m.id} className="mitem">
                <div className="mthumb2">
                  {m.thumb_url ? <img src={m.thumb_url} alt="" /> : isVideo(m) ? <video src={`${m.url}#t=0.1`} muted playsInline preload="metadata" /> : <img src={m.url} alt="" />}
                  {isVideo(m) && <i className="play">▶</i>}
                </div>
                <div className="mname">{i + 1}. {m.name}</div>
                <div className="mbtns">
                  <button className="light" disabled={i === 0} aria-label="Move earlier" onClick={() => moveMedia(m, -1)}>‹</button>
                  <button className="light" disabled={i === p.media.length - 1} aria-label="Move later" onClick={() => moveMedia(m, 1)}>›</button>
                  <button className="light" aria-label="Remove from post" onClick={() => mediaOp({ remove: m.id }).catch((e) => setErr(e.message))}>✕</button>
                </div>
              </div>
            ))}
          </div>
        )}
        {upload && <p className="muted">{upload} · keep this screen open</p>}
        {p && p.media.length > 20 && <p className="err">Instagram carousels hold up to 20 slides; this post has {p.media.length}.</p>}
        {!p?.media.length && !upload && <p className="muted">Pick several photos at once to make a carousel. They go in the order you pick them; use ‹ › to change it.</p>}
        <div className="row tight">
          <label className="btn">
            Add from {deviceWord()}
            <input type="file" accept="image/*,video/*" multiple hidden disabled={!!upload}
              onChange={(e) => { if (e.target.files?.length) addFromDevice(e.target.files); e.target.value = ""; }} />
          </label>
          <button className="light" disabled={!!upload} onClick={() => setPicker(true)}>Add from Files</button>
        </div>

        <label className="lbl">Cover image</label>
        <div className="row tight cover">
          {p?.cover_url && <img src={p.cover_thumb_url || p.cover_url} alt="" className="coverimg" />}
          <label className="btn light">
            {p?.cover_url ? "Change cover" : "Choose cover"}
            <input type="file" accept="image/*" hidden disabled={!!upload}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) setCover(f); e.target.value = ""; }} />
          </label>
          {p?.cover_url && <button className="light" onClick={removeCover}>Remove</button>}
        </div>

        <h3>Captions</h3>
        {CAPTIONS.filter((c) => form.platforms.includes(c.platform)).map((c) => (
          <Caption key={c.id} label={c.label} max={c.max} value={form.captions[c.id] || ""}
            onChange={(v) => change({ captions: { ...formRef.current.captions, [c.id]: v } })} />
        ))}
        {!form.platforms.length && <p className="muted">Pick a platform above to add its caption.</p>}

        <Caption label="Hashtags" value={form.hashtags} onChange={(v) => change({ hashtags: v })} small />
        <Caption label="On-screen text" value={form.onscreen_text} onChange={(v) => change({ onscreen_text: v })} small />
        <Caption label="Notes" value={form.notes} onChange={(v) => change({ notes: v })} small noCopy />

        <button className="danger" style={{ width: "100%", marginTop: 24 }} onClick={del}>Delete post</button>
      </div>
      {picker && <LibraryPicker exclude={new Set(p?.media.map((m) => m.key))} onPick={addFromLibrary} accept="image/*,video/*"
        onUpload={(files) => { setPicker(false); addFromDevice(files); }} onClose={() => setPicker(false)} />}
    </div>
  );
}

function guessType(name: string) {
  const n = name.toLowerCase();
  if (/\.(mp4|m4v)$/.test(n)) return "video/mp4";
  if (n.endsWith(".mov")) return "video/quicktime";
  if (n.endsWith(".webm")) return "video/webm";
  if (/\.jpe?g$/.test(n)) return "image/jpeg";
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".webp")) return "image/webp";
  if (n.endsWith(".heic")) return "image/heic";
  return "";
}

function Caption({ label, value, onChange, max, small, noCopy }: {
  label: string; value: string; onChange: (v: string) => void; max?: number; small?: boolean; noCopy?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {}
  }
  const over = max !== undefined && value.length > max;
  return (
    <div className="cap">
      <div className="caphead">
        <label className="lbl">{label}</label>
        {max !== undefined && <span className={over ? "err" : "muted"}>{value.length}/{max}</span>}
        {!noCopy && <button className="light small" disabled={!value} onClick={copy}>{copied ? "Copied" : "Copy"}</button>}
      </div>
      <textarea className={small ? "short" : ""} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** Pick files already in the studio, or upload new ones from this device. `accept` limits what can be uploaded. */
export function LibraryPicker({ exclude, onPick, onUpload, accept, onClose }: {
  exclude: Set<string>; onPick: (rows: FileRow[]) => void; onUpload: (files: File[]) => void; accept?: string; onClose: () => void;
}) {
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<{ files: FileRow[] }>("GET", "/api/files").then((j) => setFiles(j.files.filter((f) => !exclude.has(f.key)))).catch((e) => setErr(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (k: string) => setSel((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  return (
    <div className="sheet picker" role="dialog" aria-label="Add from Files">
      <div className="sheetbar">
        <button className="light" onClick={onClose}>Cancel</button>
        <button disabled={!sel.length} onClick={() => onPick(sel.map((k) => files!.find((f) => f.key === k)!))}>Add {sel.length || ""}</button>
      </div>
      <div className="sheetbody">
        <label className="btn" style={{ display: "block" }}>
          Upload from this {deviceWord()}
          <input type="file" accept={accept} multiple hidden
            onChange={(e) => { if (e.target.files?.length) onUpload([...e.target.files]); e.target.value = ""; }} />
        </label>
        <p className="muted">Or pick files already in your studio, in order.</p>
        {err && <p className="err">{err}</p>}
        {!files && !err && <p className="muted">Loading…</p>}
        {files?.length === 0 && <p className="muted">No other files yet.</p>}
        {files?.map((f) => (
          <button key={f.key} className={`pickrow ${sel.includes(f.key) ? "on" : ""}`} onClick={() => toggle(f.key)}>
            <span className="picknum">{sel.includes(f.key) ? sel.indexOf(f.key) + 1 : ""}</span>
            <span className="pickname">{f.name}<br /><span className="muted">{human(f.size)} · {new Date(f.modified).toLocaleDateString()}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}
