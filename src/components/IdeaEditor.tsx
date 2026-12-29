"use client";

import { useEffect, useRef, useState } from "react";
import { api, deviceWord, human, IDEA_KINDS, IDEA_STATUSES, IdeaItem, isVideo, post, PostItem, uploadToStorage } from "@/lib/client";
import PostCard from "./PostCard";
import { LibraryPicker } from "./PostEditor";
import type { FileRow } from "./FilesTab";
import VoiceButton from "./VoiceButton";

type Form = { title: string; kind: string; status: string; body: string; links: string; target_date: string };

const toForm = (i: IdeaItem): Form => ({
  title: i.title, kind: i.kind, status: i.status, body: i.body, links: i.links, target_date: i.target_date || "",
});

/** One brain dump item, full screen. Saves as you type. */
export default function IdeaEditor({ initial, posts, onSaved, onDeleted, onClose, onOpenPost, onPostMade }: {
  initial: IdeaItem; posts: PostItem[];
  onSaved: (i: IdeaItem) => void; onDeleted: (id: string) => void; onClose: () => void;
  onOpenPost: (p: PostItem) => void; onPostMade: (p: PostItem, i: IdeaItem) => void;
}) {
  const [form, setForm] = useState<Form>(() => toForm(initial));
  const [idea, setIdea] = useState(initial);
  const [saveState, setSaveState] = useState<"" | "saving" | "saved" | "error">("");
  const [err, setErr] = useState("");
  const [upload, setUpload] = useState("");
  const [picker, setPicker] = useState(false);
  const [copied, setCopied] = useState(false);
  const [making, setMaking] = useState(false);

  const formRef = useRef(form); formRef.current = form;
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<any>(0);
  const dirty = useRef(false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  function got(i: IdeaItem) { setIdea(i); onSaved(i); }

  function save(): Promise<void> {
    clearTimeout(timer.current);
    const run = chain.current.then(async () => {
      if (!dirty.current) return;
      dirty.current = false;
      setSaveState("saving");
      try {
        const f = formRef.current;
        const r = await api<{ idea: IdeaItem }>("PATCH", `/api/ideas/${initial.id}`, { ...f, target_date: f.target_date || null });
        got(r.idea); setSaveState("saved"); setErr("");
      } catch (e: any) { dirty.current = true; setSaveState("error"); setErr(e.message); throw e; }
    });
    chain.current = run.catch(() => {});
    return run;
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

  async function filesOp(body: unknown) {
    const r = await post<{ idea: IdeaItem }>(`/api/ideas/${initial.id}/files`, body);
    got(r.idea);
  }

  async function addFromDevice(files: FileList | File[]) {
    const list = [...files]; setErr("");
    let wake: any = null;
    try { wake = await (navigator as any).wakeLock?.request("screen"); } catch {}
    try {
      for (let n = 0; n < list.length; n++) {
        const f = list[n];
        const label = list.length > 1 ? `File ${n + 1} of ${list.length}` : f.name;
        const key = await uploadToStorage(f, { onProgress: (s, t) => setUpload(`${label}: ${Math.floor((s / t) * 100)}% of ${human(t)}`) });
        await filesOp({ add: [{ key, name: f.name, size: f.size, type: f.type }] });
      }
    } catch (e: any) { setErr(`${e.message || e}. Pick the same file again to resume.`); }
    finally { setUpload(""); wake?.release?.().catch?.(() => {}); }
  }

  async function addFromLibrary(rows: FileRow[]) {
    setPicker(false);
    try { await filesOp({ add: rows.map((r) => ({ key: r.key, name: r.name, size: r.size, type: "" })) }); }
    catch (e: any) { setErr(e.message); }
  }

  async function copyText() {
    try { await navigator.clipboard.writeText(form.body); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {}
  }

  async function makePost() {
    setMaking(true); setErr("");
    try {
      await save();
      const r = await post<{ post: PostItem; idea: IdeaItem }>(`/api/ideas/${initial.id}/promote`, {});
      got(r.idea);
      onPostMade(r.post, r.idea);
    } catch (e: any) { setErr(e.message); }
    finally { setMaking(false); }
  }

  async function del() {
    if (!confirm("Delete this from your brain dump? Its files stay in Files, and posts made from it stay.")) return;
    try { await api("DELETE", `/api/ideas/${initial.id}`); onDeleted(initial.id); }
    catch (e: any) { setErr(e.message); }
  }

  const made = idea.post_ids.map((id) => posts.find((p) => p.id === id)).filter(Boolean) as PostItem[];
  const isImg = (f: { type: string; name: string }) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name);

  return (
    <div className="sheet" role="dialog" aria-label="Brain dump item">
      <div className="sheetbar">
        <button className="light" onClick={close}>‹ Done</button>
        <span className="muted">{saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : saveState === "error" ? "Not saved" : ""}</span>
        <button className="light" disabled={!form.body} onClick={copyText}>{copied ? "Copied" : "Copy text"}</button>
      </div>
      <div className="sheetbody">
        {err && <p className="err">{err}</p>}
        <input className="title-in" placeholder="Title" value={form.title} onChange={(e) => change({ title: e.target.value })} />

        <label className="lbl">What is it</label>
        <div className="chips">
          {IDEA_KINDS.map((k) => (
            <button key={k.id} className={`pill ${form.kind === k.id ? "on" : ""}`} onClick={() => change({ kind: k.id })}>{k.label}</button>
          ))}
        </div>

        <label className="lbl">Status</label>
        <div className="seg wide">
          {IDEA_STATUSES.map((s) => (
            <button key={s.id} className={form.status === s.id ? `on i-${s.id}` : ""} onClick={() => change({ status: s.id })}>{s.label}</button>
          ))}
        </div>

        <label className="lbl">Target date (optional)</label>
        <div className="row tight">
          <input type="date" value={form.target_date} onChange={(e) => change({ target_date: e.target.value })} />
          {form.target_date && <button className="light grow0" onClick={() => change({ target_date: "" })}>Clear</button>}
        </div>

        <label className="lbl">Notes, outline, script or draft</label>
        <textarea className="ideabody" value={form.body} placeholder="Anything goes. Tap Talk it out to add by voice."
          onChange={(e) => change({ body: e.target.value })} />
        <VoiceButton label="Add by voice" onText={(t) => { const b = formRef.current.body; change({ body: b.trim() ? `${b.trimEnd()}\n\n${t}` : t }); }} />
        <p className="muted" style={{ margin: "4px 0 0" }}>{form.body.trim() ? form.body.trim().split(/\s+/).length : 0} words</p>

        <label className="lbl">Links (one per line)</label>
        <textarea className="short" value={form.links} placeholder="https://…" onChange={(e) => change({ links: e.target.value })} />
        {form.links.split("\n").map((l) => l.trim()).filter((l) => /^https?:\/\//.test(l)).map((l) => (
          <a key={l} href={l} target="_blank" rel="noreferrer" className="ideaurl">{l}</a>
        ))}

        <h3>Files</h3>
        {idea.files.map((f) => (
          <div key={f.key} className="ideafile">
            <a href={f.url} target="_blank" rel="noreferrer" className="ifthumb">
              {isImg(f) ? <img src={f.url} alt="" loading="lazy" /> : <span>{isVideo(f) ? "▶" : "📄"}</span>}
            </a>
            <div className="ifname">{f.name}<br /><span className="muted">{f.size ? human(f.size) : ""}</span></div>
            <button className="light small" aria-label="Remove" onClick={() => filesOp({ remove: f.key }).catch((e) => setErr(e.message))}>✕</button>
          </div>
        ))}
        {upload && <p className="muted">{upload} · keep this screen open</p>}
        {!idea.files.length && !upload && <p className="muted">Screenshots, voice notes, raw footage. Claude chats can add files here too.</p>}
        <div className="row tight">
          <label className="btn">
            Add from {deviceWord()}
            <input type="file" multiple hidden disabled={!!upload}
              onChange={(e) => { if (e.target.files?.length) addFromDevice(e.target.files); e.target.value = ""; }} />
          </label>
          <button className="light" disabled={!!upload} onClick={() => setPicker(true)}>Add from Files</button>
        </div>

        <h3>Posts from this</h3>
        {made.map((p) => <PostCard key={p.id} p={p} onOpen={async (x) => { try { await save(); } catch {} onOpenPost(x); }} />)}
        <p className="muted">Turn this into a post card on the planner (for example, a teaser Reel for this video). Its text goes into the post’s notes.</p>
        <button style={{ width: "100%" }} disabled={making || !!upload} onClick={makePost}>{making ? "Making…" : "Make a post from this"}</button>

        <button className="danger" style={{ width: "100%", marginTop: 24 }} onClick={del}>Delete</button>
      </div>
      {picker && <LibraryPicker exclude={new Set(idea.files.map((f) => f.key))} onPick={addFromLibrary}
        onUpload={(files) => { setPicker(false); addFromDevice(files); }} onClose={() => setPicker(false)} />}
    </div>
  );
}
