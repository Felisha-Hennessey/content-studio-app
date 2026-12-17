"use client";

import { useEffect, useRef, useState } from "react";
import { post } from "@/lib/client";

// Talk instead of type. Records with the phone's mic (works the same on Android and iPhone, in the
// browser or the home-screen app), then the studio turns it into text with Cloudflare Workers AI.
// The audio is cut into short pieces at quiet moments so long rambles work and no word is split.

const RATE = 16000;            // what the speech model wants
const MAX_SECONDS = 15 * 60;   // stop on its own after 15 minutes
const PIECE = 25, MIN_PIECE = 18, MAX_PIECE = 32; // seconds per piece sent for text

type State = { s: "idle" } | { s: "rec"; secs: number } | { s: "work"; done: number; total: number } | { s: "fail"; msg: string };

export default function VoiceButton({ onText, label = "Talk it out" }: { onText: (text: string) => void; label?: string }) {
  const [st, setSt] = useState<State>({ s: "idle" });
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const parts = useRef<Blob[]>([]);
  const last = useRef<Blob | null>(null);
  const tick = useRef<any>(0);
  const wake = useRef<any>(null);
  const onTextRef = useRef(onText); onTextRef.current = onText;

  useEffect(() => () => { cleanup(); rec.current?.state === "recording" && rec.current.stop(); }, []);

  function cleanup() {
    clearInterval(tick.current);
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    wake.current?.release?.().catch?.(() => {}); wake.current = null;
  }

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setSt({ s: "fail", msg: "This browser can't record. Tap the mic on your keyboard instead." });
      return;
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setSt({ s: "fail", msg: "The studio needs your microphone. Allow it in your browser’s site settings, then try again." });
      return;
    }
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((t) => MediaRecorder.isTypeSupported?.(t));
    const r = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined);
    parts.current = [];
    r.ondataavailable = (e) => { if (e.data?.size) parts.current.push(e.data); };
    r.onstop = () => {
      cleanup();
      const blob = new Blob(parts.current, { type: r.mimeType || type || "audio/webm" });
      parts.current = [];
      last.current = blob;
      transcribe(blob);
    };
    rec.current = r;
    r.start(1000);
    try { wake.current = await (navigator as any).wakeLock?.request("screen"); } catch {}
    const began = Date.now();
    setSt({ s: "rec", secs: 0 });
    tick.current = setInterval(() => {
      const secs = Math.floor((Date.now() - began) / 1000);
      setSt({ s: "rec", secs });
      if (secs >= MAX_SECONDS) stop();
    }, 500);
  }

  function stop() {
    clearInterval(tick.current);
    if (rec.current?.state === "recording") rec.current.stop();
  }

  async function transcribe(blob: Blob) {
    setSt({ s: "work", done: 0, total: 1 });
    try {
      const samples = await decode(blob);
      const pieces = split(samples).filter((p) => !silent(p));
      if (!pieces.length) { setSt({ s: "fail", msg: "Didn’t catch anything. Check the mic and try again." }); return; }
      setSt({ s: "work", done: 0, total: pieces.length });
      const texts: string[] = new Array(pieces.length).fill("");
      let next = 0, done = 0;
      const worker = async () => {
        while (next < pieces.length) {
          const i = next++;
          const r = await post<{ text: string }>("/api/transcribe", { audio: await toBase64(wav(pieces[i])) });
          texts[i] = r.text;
          setSt({ s: "work", done: ++done, total: pieces.length });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      const text = texts.map((t) => t.trim()).filter(Boolean).join(" ");
      if (!text) { setSt({ s: "fail", msg: "Didn’t catch any words. Try again a little closer to the mic." }); return; }
      last.current = null;
      onTextRef.current(text);
      setSt({ s: "idle" });
    } catch (e: any) {
      setSt({ s: "fail", msg: `${e?.message || e}. Your recording is kept: tap Try again.` });
    }
  }

  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  if (st.s === "rec") return (
    <button type="button" className="voicebtn rec" onClick={stop} aria-label="Stop recording">
      <span className="voicedot" /> Stop · {mmss(st.secs)}
    </button>
  );
  if (st.s === "work") return (
    <button type="button" className="voicebtn light" disabled>
      Turning it into text…{st.total > 1 ? ` ${st.done} of ${st.total}` : ""}
    </button>
  );
  return (
    <div className="voicewrap">
      <button type="button" className="voicebtn light" onClick={start}>🎙️ {label}</button>
      {st.s === "fail" && (
        <p className="err" style={{ margin: "6px 0 0" }}>
          {st.msg}{" "}
          {last.current && <button type="button" className="light small" onClick={() => last.current && transcribe(last.current)}>Try again</button>}
        </p>
      )}
    </div>
  );
}

/** Any recording (webm on Android, mp4 on iPhone) to mono 16 kHz samples. */
async function decode(blob: Blob): Promise<Float32Array> {
  const buf = await blob.arrayBuffer();
  const W = window as any;
  const Off = W.OfflineAudioContext || W.webkitOfflineAudioContext;
  let ctx: any;
  try { ctx = new Off(1, 1, RATE); } catch { ctx = new Off(1, 1, 44100); }
  const audio: AudioBuffer = await new Promise((ok, bad) => {
    const p = ctx.decodeAudioData(buf, ok, () => bad(new Error("Couldn't read the recording")));
    p?.then?.(ok, () => bad(new Error("Couldn't read the recording")));
  });
  const n = audio.length, ch = audio.numberOfChannels;
  let mono = audio.getChannelData(0);
  if (ch > 1) {
    mono = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = audio.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
  }
  if (audio.sampleRate === RATE) return mono;
  const ratio = audio.sampleRate / RATE, out = new Float32Array(Math.floor(n / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio), b = Math.min(n, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += mono[j];
    out[i] = s / Math.max(1, b - a);
  }
  return out;
}

/** Cuts into ~25 s pieces, each cut at the quietest moment between 18 and 32 s. */
export function split(x: Float32Array): Float32Array[] {
  const out: Float32Array[] = [];
  const win = RATE / 10; // 100 ms
  let at = 0;
  while (x.length - at > MAX_PIECE * RATE) {
    let best = at + PIECE * RATE, bestE = Infinity;
    for (let s = at + MIN_PIECE * RATE; s + win <= at + MAX_PIECE * RATE; s += win / 2) {
      let e = 0; for (let i = s; i < s + win; i++) e += x[i] * x[i];
      if (e < bestE) { bestE = e; best = s + win / 2; }
    }
    out.push(x.subarray(at, best)); at = best;
  }
  if (x.length - at > 0) out.push(x.subarray(at));
  return out;
}

/** Skip pieces that are all silence (the speech model can invent words for those). */
export function silent(x: Float32Array): boolean {
  if (x.length < RATE / 2) return true;
  let peak = 0; const win = RATE / 20;
  for (let s = 0; s + win <= x.length; s += win) {
    let e = 0; for (let i = s; i < s + win; i++) e += x[i] * x[i];
    peak = Math.max(peak, Math.sqrt(e / win));
  }
  return peak < 0.01;
}

export function wav(x: Float32Array): Blob {
  const b = new DataView(new ArrayBuffer(44 + x.length * 2));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) b.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); b.setUint32(4, 36 + x.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, RATE, true); b.setUint32(28, RATE * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  w(36, "data"); b.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 0x7fff, true);
  return new Blob([b.buffer], { type: "audio/wav" });
}

const toBase64 = (blob: Blob) => new Promise<string>((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] || "");
  r.onerror = () => bad(new Error("Couldn't prepare the recording"));
  r.readAsDataURL(blob);
});
