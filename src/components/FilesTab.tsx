"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { deviceWord, human, isIOS, MiB, post, uploadToStorage } from "@/lib/client";
import { applyLook, LookId, LOOKS } from "@/lib/themes";
import Reminders from "./Reminders";
import LinkInBio from "./LinkInBio";

export type FileRow = { key: string; name: string; size: number; modified: string };
const PHOTOS_MAX = 1500 * MiB; // iPhone share sheet needs the whole video in memory

export default function FilesTab() {
  const [files, setFiles] = useState<FileRow[]>([]);
  const [listErr, setListErr] = useState("");
  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/files");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setFiles(j.files); setListErr("");
    } catch (e: any) { setListErr(e.message || "Couldn't load files"); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  return (
    <>
      <SellerCodes />
      <Reminders />
      <LinkInBio />
      <LookPicker />
      <ConnectClaude />
      <Uploader onDone={refresh} />
      <ClaudeAccess />
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2>All files</h2>
          <button className="light" onClick={refresh}>Refresh</button>
        </div>
        {listErr && <p className="err">{listErr}</p>}
        {files.length === 0 && !listErr && <p className="muted">Nothing here yet.</p>}
        {files.map((f) => <FileItem key={f.key} f={f} onDeleted={refresh} />)}
      </div>
    </>
  );
}

// ---------- Seller's studio only: make license codes for buyers ----------

type Issued = { id: string; name: string; date: string };

function SellerCodes() {
  const [info, setInfo] = useState<{ seller: boolean; publicKey?: string; published?: boolean; issued?: Issued[] } | null>(null);
  const [buyer, setBuyer] = useState("");
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const load = useCallback(() => { fetch("/api/seller").then((r) => r.json()).then(setInfo).catch(() => {}); }, []);
  useEffect(load, [load]);
  if (!info?.seller) return null;
  async function make() {
    setErr(""); setMsg(""); setCode("");
    try {
      const r = await post<{ code: string }>("/api/seller", { buyer });
      setCode(r.code); setBuyer(""); load();
      try { await navigator.clipboard.writeText(r.code); setMsg("Copied. Paste it into your email to the buyer."); } catch {}
    } catch (e: any) { setErr(e.message); }
  }
  return (
    <div className="card">
      <h2>License codes</h2>
      <p className="muted">After each sale, make a code for the buyer and send it to them. Their studio asks for it the first time they sign in.</p>
      {!info.published && (
        <p className="err">Not switched on in the for-sale version yet. Seller key: <code style={{ wordBreak: "break-all" }}>{info.publicKey}</code></p>
      )}
      <input placeholder="Buyer's name or email" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
      <div className="row"><button onClick={make} disabled={!buyer.trim()}>Make a license code</button></div>
      {code && <textarea readOnly value={code} onFocus={(e) => e.target.select()} />}
      {msg && <p className="muted">{msg}</p>}
      {err && <p className="err">{err}</p>}
      {!!info.issued?.length && (
        <details>
          <summary className="muted">Codes made ({info.issued.length})</summary>
          <ul>{info.issued.map((i) => <li key={i.id}>{i.date} · {i.name}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

// ---------- Upload from this device: multipart, 3 parts at a time, resumable ----------

function Uploader({ onDone }: { onDone: () => void }) {
  const [status, setStatus] = useState("");
  const [pct, setPct] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    setBusy(true); setErr(""); setPct(0);
    let wake: any = null;
    try { wake = await (navigator as any).wakeLock?.request("screen"); } catch {}
    try {
      const t0 = Date.now(); let first = -1;
      await uploadToStorage(file, {
        onStatus: setStatus,
        onProgress: (sent, total) => {
          if (first < 0) first = sent;
          setPct(Math.floor((sent / total) * 100));
          const rate = (sent - first) / Math.max(1, (Date.now() - t0) / 1000);
          const left = rate > 0 ? Math.round((total - sent) / rate) : 0;
          setStatus(`${human(sent)} of ${human(total)} · ${human(rate)}/s${left ? ` · about ${left > 90 ? Math.round(left / 60) + " min" : left + " s"} left` : ""}`);
        },
      });
      setPct(100); setStatus(`Uploaded ${file.name} (${human(file.size)})`);
      onDone();
    } catch (e: any) {
      setErr(`${e.message || e}. Pick the same file again to resume.`);
    } finally {
      wake?.release?.().catch?.(() => {});
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="card">
      <h2>Upload from this {deviceWord()}</h2>
      <input ref={input} type="file" accept="video/*,image/*" disabled={busy}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
      {(busy || pct > 0) && <div className="bar"><div style={{ width: `${pct}%` }} /></div>}
      {status && <p className="muted">{status}</p>}
      {busy && <p className="muted">Keep this screen open until it finishes.</p>}
      {err && <p className="err">{err}</p>}
    </div>
  );
}

// ---------- Claude connector: every Claude chat can add and update posts ----------

function ConnectClaude() {
  const [info, setInfo] = useState<{ url: string; last_used: string | null } | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try { const r = await fetch("/api/connector"); const j = await r.json(); if (!r.ok) throw new Error(j.error); setInfo(j); }
    catch (e: any) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  async function copy() {
    if (!info) return;
    try { await navigator.clipboard.writeText(info.url); setMsg("Copied. Now follow the steps below."); }
    catch { setMsg("Press and hold the address above to copy it."); }
  }
  async function disconnect() {
    if (!window.confirm("Disconnect every Claude chat from your studio? You can connect again any time.")) return;
    try { await post("/api/connector", { disconnect: true }); setMsg("Disconnected. In Claude, tap Connect on the connector to sign in again."); load(); }
    catch (e: any) { setErr(e.message); }
  }
  return (
    <div className="card">
      <h2>Connect Claude</h2>
      <p className="muted">Lets any Claude chat add posts, write captions, set dates and upload finished videos into your studio. Set it up once.</p>
      {info && <input readOnly value={info.url} onFocus={(e) => e.target.select()} />}
      <div className="row"><button onClick={copy} disabled={!info}>Copy connector address</button></div>
      {msg && <p className="muted">{msg}</p>}
      <details style={{ marginTop: 10 }}>
        <summary className="muted">How to add it in Claude</summary>
        <ol className="muted" style={{ paddingLeft: 20 }}>
          <li>In Claude, open Plugins (in the left menu, or in Settings). On some versions it&rsquo;s called Connectors or Customize.</li>
          <li>Tap Add custom connector. Name: Content Studio. Paste the address. Tap Add.</li>
          <li>Tap Connect. Enter your studio password and tap Allow.</li>
          <li>In a chat, ask: &ldquo;What&rsquo;s on my Content Studio calendar this week?&rdquo;</li>
        </ol>
      </details>
      <p className="muted">{info?.last_used ? `Claude last used it ${new Date(info.last_used).toLocaleString()}.` : "Not used by Claude yet."}</p>
      <button className="danger" onClick={disconnect}>Disconnect all Claude chats</button>
      {err && <p className="err">{err}</p>}
    </div>
  );
}

// ---------- Give a Claude chat access (24-hour pass) ----------

function ClaudeAccess() {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  async function make() {
    const { ticket, origin } = await post<{ ticket: string; origin: string }>("/api/ticket", {});
    const t = [
      "Use my Content Studio dashboard for videos in this chat (pass valid 24 hours).",
      `First run: curl -sO ${origin}/studio.py`,
      `To upload a finished video: python3 studio.py --site ${origin} --ticket ${ticket} upload FILE`,
      `To see what's there: python3 studio.py --site ${origin} --ticket ${ticket} list`,
      `To pull a video into this chat: python3 studio.py --site ${origin} --ticket ${ticket} download NAME`,
    ].join("\n");
    setText(t);
    try { await navigator.clipboard.writeText(t); setCopied(true); } catch { setCopied(false); }
  }
  return (
    <div className="card">
      <h2>Give a Claude chat access</h2>
      <p className="muted">Copies a note to paste into a Claude chat. It lets that chat upload and download videos for 24 hours.</p>
      <button onClick={make}>Copy note for Claude</button>
      {copied && <p className="muted">Copied. Paste it into your Claude chat.</p>}
      {text && !copied && <textarea readOnly value={text} onFocus={(e) => e.target.select()} />}
    </div>
  );
}

// ---------- One video: save to Photos / download / link ----------

function FileItem({ f, onDeleted }: { f: FileRow; onDeleted: () => void }) {
  const ios = isIOS();
  const [prep, setPrep] = useState<{ pct: number; file?: File } | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function link(attachment: boolean) {
    return post<{ url: string; name: string }>("/api/files/link", { key: f.key, attachment });
  }

  async function download() {
    setErr("");
    try { const { url } = await link(true); window.location.href = url; }
    catch (e: any) { setErr(e.message); }
  }

  async function prepare() {
    setErr(""); setPrep({ pct: 0 });
    try {
      const { url, name } = await link(false);
      const r = await fetch(url);
      if (!r.ok || !r.body) throw new Error(`storage ${r.status}`);
      const reader = r.body.getReader();
      const chunks: Uint8Array[] = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.length;
        setPrep({ pct: Math.floor((got / f.size) * 100) });
      }
      const type = name.toLowerCase().endsWith(".mov") ? "video/quicktime" : name.toLowerCase().match(/\.(jpe?g)$/) ? "image/jpeg" : name.toLowerCase().endsWith(".png") ? "image/png" : "video/mp4";
      setPrep({ pct: 100, file: new File(chunks as BlobPart[], name, { type }) });
    } catch (e: any) { setPrep(null); setErr(`Couldn't load it: ${e.message}`); }
  }

  async function share() {
    if (!prep?.file) return;
    try {
      if (!navigator.canShare?.({ files: [prep.file] })) throw new Error("This browser can't hand videos to Photos. Use Download instead.");
      await navigator.share({ files: [prep.file] });
      setMsg(ios ? "If you tapped Save Video, it's in Photos." : "Done.");
    } catch (e: any) { if (e?.name !== "AbortError") setErr(e.message); }
  }

  async function copyForClaude() {
    setErr("");
    try {
      const { url, name } = await link(false);
      const t = `Download this video from my Content Studio (link works 12 hours):\ncurl -L -o "${name}" "${url}"`;
      await navigator.clipboard.writeText(t);
      setMsg("Copied a download note for Claude. Paste it into your chat.");
    } catch (e: any) { setErr(e.message); }
  }

  async function del() {
    if (!window.confirm(`Delete ${f.name}?`)) return;
    try { await post("/api/files/delete", { key: f.key }); onDeleted(); } catch (e: any) { setErr(e.message); }
  }

  const canPhotos = f.size <= PHOTOS_MAX;
  return (
    <div className="file">
      <div className="name">{f.name}</div>
      <div className="muted">{human(f.size)} · {new Date(f.modified).toLocaleString()}</div>
      <div className="row">
        {canPhotos && !prep && <button onClick={prepare}>{ios ? "Save to Photos" : "Save / Share"}</button>}
        {prep && !prep.file && <button disabled>Loading {prep.pct}%</button>}
        {prep?.file && <button onClick={share}>{ios ? "Tap to Save Video" : "Tap to Save / Share"}</button>}
        <button className="light" onClick={download}>Download</button>
        <button className="light" onClick={copyForClaude}>Copy for Claude</button>
        <button className="danger" onClick={del}>Delete</button>
      </div>
      {!canPhotos && ios && <p className="muted">Too big to hand straight to Photos. Download saves it to the Files app; from there tap Share, then Save Video.</p>}
      {msg && <p className="muted">{msg}</p>}
      {err && <p className="err">{err}</p>}
    </div>
  );
}

// ---------- Look: pick the studio's colors and fonts ----------

function LookPicker() {
  const [on, setOn] = useState<string>(() => (typeof document === "undefined" ? "" : document.documentElement.dataset.look || ""));
  const [err, setErr] = useState("");
  async function pick(id: LookId) {
    const before = on;
    setOn(id); applyLook(id); setErr("");
    try { await post("/api/look", { look: id }); }
    catch (e: any) { setErr(e.message || "Couldn't save the look"); setOn(before); if (before) applyLook(before as LookId); }
  }
  return (
    <div className="card">
      <h2>Look</h2>
      <p className="muted" style={{ marginTop: 0 }}>Change the studio&rsquo;s colors any time. Every phone and computer switches too.</p>
      <div className="looks">
        {LOOKS.map((l) => (
          <button key={l.id} className={`look${on === l.id ? " on" : ""}`} aria-pressed={on === l.id} onClick={() => pick(l.id)}>
            <span className="sw" aria-hidden="true">{l.swatches.map((c) => <i key={c} style={{ background: c }} />)}</span>
            <span><b>{l.name}</b><small>{l.note}</small></span>
            {on === l.id && <span className="check">In use</span>}
          </button>
        ))}
      </div>
      {err && <p className="err">{err}</p>}
    </div>
  );
}
