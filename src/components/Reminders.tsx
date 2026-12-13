"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, isIOS, post } from "@/lib/client";

type Device = { id: string; endpoint: string; label: string; created_at: string };
type Info = { publicKey: string; prefs: { lead: number; dayTime: string }; timezone: string; devices: Device[] };

const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const standalone = () => typeof window !== "undefined" && (matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true);
const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
function deviceName() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return /SM-|Samsung/i.test(ua) ? "Samsung phone" : "Android phone";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows computer";
  return "Computer";
}

/** Post reminders: a phone notification when a post is due. Each phone or computer turns them on for itself. */
export default function Reminders() {
  const [info, setInfo] = useState<Info | null>(null);
  const [mine, setMine] = useState<string | null>(null); // this device's subscription endpoint
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const reg = useRef<ServiceWorkerRegistration | null>(null);

  const load = useCallback(async () => {
    try { setInfo(await api<Info>("GET", "/api/reminders")); } catch (e: any) { setErr(e.message); }
    if (supported()) {
      try {
        reg.current = await navigator.serviceWorker.ready;
        const s = await reg.current.pushManager.getSubscription();
        setMine(s?.endpoint || null);
      } catch {}
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const on = !!(mine && info?.devices.some((d) => d.endpoint === mine));
  const needsHomeScreen = isIOS() && !standalone();

  async function turnOn() {
    setErr(""); setMsg("");
    if (!info || !reg.current) { setErr("Still getting ready. Try again in a moment."); return; }
    setBusy(true);
    try {
      // Ask first, right inside the tap: iPhone only allows the question then.
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("blocked");
      let sub = await reg.current.pushManager.getSubscription();
      if (sub) {
        // A subscription made with another key won't work; start fresh.
        const k = sub.options?.applicationServerKey;
        const same = k && new Uint8Array(k).join() === unb64(info.publicKey).join();
        if (!same) { await sub.unsubscribe(); sub = null; }
      }
      if (!sub) sub = await reg.current.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(info.publicKey) });
      await post("/api/reminders", { action: "subscribe", sub: sub.toJSON(), label: deviceName() });
      setMine(sub.endpoint);
      await post("/api/reminders", { action: "test", endpoint: sub.endpoint });
      setMsg("Reminders are on for this device. A test notification is on its way.");
      await load();
    } catch (e: any) {
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        setErr("The question was closed without an answer. Tap the button again and choose Allow.");
      } else if (typeof Notification !== "undefined" && Notification.permission === "denied") {
        setErr(isIOS()
          ? "Notifications are blocked. On your iPhone open Settings, then Notifications, find Studio, and turn on Allow Notifications. Then tap the button again."
          : "Notifications are blocked for this site. Tap the lock or settings icon next to the web address (or long-press the app icon, then App info, then Notifications), allow notifications, and tap the button again.");
      } else setErr(e?.message || "Couldn't turn on reminders");
    } finally { setBusy(false); }
  }

  async function turnOff() {
    setErr(""); setMsg(""); setBusy(true);
    try {
      const s = await reg.current?.pushManager.getSubscription();
      if (s) { await post("/api/reminders", { action: "remove", endpoint: s.endpoint }); await s.unsubscribe().catch(() => {}); }
      setMine(null); setMsg("Reminders are off for this device."); await load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  async function test() {
    setErr(""); setMsg(""); setBusy(true);
    try { await post("/api/reminders", { action: "test", endpoint: mine }); setMsg("Sent. It should show up in a few seconds."); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  async function savePrefs(p: Partial<Info["prefs"]>) {
    if (!info) return;
    const next = { ...info.prefs, ...p };
    setInfo({ ...info, prefs: next });
    try { await post("/api/reminders", { action: "prefs", ...next }); } catch (e: any) { setErr(e.message); }
  }

  async function removeDevice(id: string) {
    try { await post("/api/reminders", { action: "remove", id }); await load(); } catch (e: any) { setErr(e.message); }
  }

  return (
    <div className="card">
      <h2>Post reminders</h2>
      <p className="muted">Get a notification on your phone when it’s time to post. Tap it to open the post with its files and captions ready.</p>
      {needsHomeScreen ? (
        <p className="err">On iPhone, reminders only work in the home screen app. In Safari tap Share, then Add to Home Screen. Open Studio from your home screen and come back here.</p>
      ) : !supported() ? (
        <p className="err">This browser can’t show notifications. On Android use Chrome or Samsung Internet; on iPhone add the studio to your home screen first.</p>
      ) : on ? (
        <div className="row">
          <button className="light" onClick={test} disabled={busy}>Send a test</button>
          <button className="light" onClick={turnOff} disabled={busy}>Turn off on this device</button>
        </div>
      ) : (
        <div className="row"><button onClick={turnOn} disabled={busy || !info}>{busy ? "Turning on…" : "Turn on reminders on this device"}</button></div>
      )}
      {info && (
        <>
          <div className="row tight" style={{ marginTop: 12 }}>
            <label className="muted" style={{ flex: "0 0 auto" }}>Remind me</label>
            <select value={info.prefs.lead} onChange={(e) => savePrefs({ lead: Number(e.target.value) })}>
              <option value={0}>at posting time</option>
              <option value={15}>15 minutes before</option>
              <option value={60}>1 hour before</option>
            </select>
          </div>
          <div className="row tight" style={{ marginTop: 8 }}>
            <label className="muted" style={{ flex: "0 0 auto" }}>Posts with a day but no time, at</label>
            <input type="time" style={{ flex: "0 0 150px" }} value={info.prefs.dayTime} onChange={(e) => e.target.value && savePrefs({ dayTime: e.target.value })} />
          </div>
          <p className="muted" style={{ fontSize: 13 }}>Reminders go out for any post on the calendar that isn’t marked Posted. Times follow {info.timezone.replace(/_/g, " ")}.</p>
          {!!info.devices.length && (
            <details>
              <summary className="muted">Devices getting reminders ({info.devices.length})</summary>
              {info.devices.map((d) => (
                <div key={d.id} className="row tight" style={{ marginTop: 6 }}>
                  <span>{d.label || "Device"}{d.endpoint === mine ? " (this one)" : ""} · since {d.created_at.slice(0, 10)}</span>
                  <button className="light" style={{ flex: "0 0 auto" }} onClick={() => removeDevice(d.id)}>Remove</button>
                </div>
              ))}
            </details>
          )}
        </>
      )}
      {msg && <p className="muted">{msg}</p>}
      {err && <p className="err">{err}</p>}
    </div>
  );
}
