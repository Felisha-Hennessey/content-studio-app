"use client";

import { useEffect, useState } from "react";
import { api, post } from "@/lib/client";
import { LOOKS } from "@/lib/themes";

type Link = { id: string; label: string; url: string; on: boolean };
type Bio = { on: boolean; name: string; bio: string; photo: string; look: string; links: Link[] };
type Data = { bio: Bio; counts: Record<string, number>; url: string };

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Shrinks a photo to a small square JPEG so it can be saved with the page. */
async function squarePhoto(file: File, size = 320): Promise<string> {
  const img = await createImageBitmap(file);
  const s = Math.min(img.width, img.height);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  c.getContext("2d")!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
  return c.toDataURL("image/jpeg", 0.85);
}

/** Card in the Files tab: is the page live, its address, and a button to edit it. */
export default function LinkInBio() {
  const [data, setData] = useState<Data | null>(null);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const load = () => api<Data>("GET", "/api/bio").then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (!data) return err ? <div className="card"><h2>Link in bio</h2><p className="err">{err}</p></div> : null;
  const live = data.bio.on;
  return (
    <div className="card">
      <h2>Link in bio</h2>
      <p className="muted">A simple page with your links, to put in your Instagram, TikTok or any profile. It’s the only part of your studio anyone else can see.</p>
      {live ? (
        <>
          <p><a href={data.url} target="_blank" rel="noopener" style={{ wordBreak: "break-all" }}>{data.url}</a></p>
          <p className="muted" style={{ fontSize: 13 }}>Last 30 days: {plural(data.counts._view || 0, "visit")}, {plural(Object.entries(data.counts).filter(([k]) => k !== "_view").reduce((n, [, v]) => n + v, 0), "link tap")}.</p>
        </>
      ) : <p className="muted">{data.bio.links.length ? "Your page is switched off, so nobody can see it." : "Not set up yet."}</p>}
      <div className="row">
        <button onClick={() => setEditing(true)}>{data.bio.links.length || data.bio.name ? "Edit my page" : "Make my page"}</button>
        {live && (
          <button className="light" onClick={async () => { try { await navigator.clipboard.writeText(data.url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {} }}>
            {copied ? "Copied" : "Copy link"}
          </button>
        )}
      </div>
      {editing && <BioEditor data={data} onClose={() => { setEditing(false); load(); }} />}
    </div>
  );
}

function BioEditor({ data, onClose }: { data: Data; onClose: () => void }) {
  const [b, setB] = useState<Bio>(() => ({ ...data.bio, links: data.bio.links.length ? data.bio.links : [{ id: "", label: "", url: "", on: true }] }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
  const set = (p: Partial<Bio>) => { setB((x) => ({ ...x, ...p })); setSaved(false); };
  const setLink = (i: number, p: Partial<Link>) => set({ links: b.links.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= b.links.length) return;
    const links = [...b.links];
    [links[i], links[j]] = [links[j], links[i]];
    set({ links });
  };

  async function save(publish?: boolean) {
    setErr(""); setBusy(true);
    try {
      const links = b.links.filter((l) => l.label.trim() || l.url.trim());
      const r = await post<{ bio: Bio }>("/api/bio", { ...b, links, on: publish ?? b.on });
      setB(r.bio.links.length ? r.bio : { ...r.bio, links: [{ id: "", label: "", url: "", on: true }] });
      setSaved(true);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="sheet">
      <div className="sheetbar">
        <button className="light" onClick={onClose}>Done</button>
        <strong>Link in bio</strong>
        <button onClick={() => save()} disabled={busy}>{busy ? "Saving…" : saved ? "Saved" : "Save"}</button>
      </div>
      <div className="sheetbody">
        {err && <p className="err">{err}</p>}
        <div className="card">
          <label style={{ display: "flex", gap: 12, alignItems: "center", fontWeight: 600 }}>
            <input type="checkbox" checked={b.on} onChange={(e) => save(e.target.checked)} style={{ width: 22, height: 22 }} />
            {b.on ? "Page is live" : "Page is off (nobody can see it)"}
          </label>
          {b.on && <p className="muted" style={{ fontSize: 13 }}><a href={data.url} target="_blank" rel="noopener">{data.url}</a></p>}
        </div>

        <div className="card">
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            {b.photo ? <img className="bioedphoto" src={b.photo} alt="" /> : <div className="bioedphoto" />}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label className="btn light" style={{ textAlign: "center" }}>
                {b.photo ? "Change photo" : "Add a photo"}
                <input type="file" accept="image/*" hidden onChange={async (e) => {
                  const f = e.target.files?.[0]; e.target.value = "";
                  if (!f) return;
                  try { set({ photo: await squarePhoto(f) }); } catch { setErr("That photo couldn't be opened. Try a JPG or PNG."); }
                }} />
              </label>
              {b.photo && <button className="light" onClick={() => set({ photo: "" })}>Remove photo</button>}
            </div>
          </div>
          <input placeholder="Your name or business name" value={b.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} style={{ marginTop: 12 }} />
          <textarea placeholder="One or two lines about you (optional)" value={b.bio} maxLength={300} rows={2} onChange={(e) => set({ bio: e.target.value })} style={{ marginTop: 8, width: "100%" }} />
          <div className="row tight" style={{ marginTop: 8 }}>
            <label className="muted" style={{ flex: "0 0 auto" }}>Look</label>
            <select value={b.look} onChange={(e) => set({ look: e.target.value })}>
              {LOOKS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        </div>

        <div className="card">
          <h2>Links</h2>
          <p className="muted" style={{ fontSize: 13 }}>Your first link stands out at the top. Web addresses, emails and phone numbers all work.</p>
          {b.links.map((l, i) => (
            <div key={l.id || `new-${i}`} className={`biorow${l.on ? "" : " off"}`}>
              <input placeholder="Button text, e.g. Book a call" value={l.label} maxLength={80} onChange={(e) => setLink(i, { label: e.target.value })} />
              <input placeholder="https://… or email or phone" value={l.url} inputMode="url" autoCapitalize="none" autoCorrect="off" onChange={(e) => setLink(i, { url: e.target.value })} />
              <div className="row tight">
                <button className="light" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                <button className="light" onClick={() => move(i, 1)} disabled={i === b.links.length - 1} aria-label="Move down">↓</button>
                <button className="light" onClick={() => setLink(i, { on: !l.on })}>{l.on ? "Hide" : "Show"}</button>
                <button className="light" onClick={() => set({ links: b.links.filter((_, j) => j !== i) })}>Delete</button>
              </div>
              {l.id && data.counts[l.id] ? <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>{plural(data.counts[l.id], "tap")} in the last 30 days</p> : null}
            </div>
          ))}
          <div className="row">
            <button className="light" onClick={() => set({ links: [...b.links, { id: "", label: "", url: "", on: true }] })} disabled={b.links.length >= 30}>+ Add a link</button>
          </div>
        </div>
        <div className="row"><button className="big" onClick={() => save()} disabled={busy}>{busy ? "Saving…" : saved ? "Saved" : "Save"}</button></div>
      </div>
    </div>
  );
}
