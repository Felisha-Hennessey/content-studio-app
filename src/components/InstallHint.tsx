"use client";
// A small card on phones that helps put the studio on the home screen, so it opens
// full screen like an app. Hidden once it's installed, or after "Not now".
import { useEffect, useState } from "react";

type Mode = "android-button" | "android-menu" | "iphone" | "iphone-other" | "desktop-site" | null;
const KEY = "studio-install-hint";

function pickMode(): Mode {
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
  if (standalone) return null;
  const ua = navigator.userAgent;
  const touch = navigator.maxTouchPoints > 0;
  // A phone in "Desktop site" mode pretends to be a computer and shows a tiny, zoomed-out page.
  if (touch && Math.min(screen.width, screen.height) < 600 && window.innerWidth >= 900) return "desktop-site";
  if (!matchMedia("(max-width: 760px)").matches || !touch) return null;
  if (/iPhone|iPad|iPod/.test(ua)) return /CriOS|FxiOS|EdgiOS/.test(ua) ? "iphone-other" : "iphone";
  if (/Android/.test(ua)) return (window as any).__installPrompt ? "android-button" : "android-menu";
  return null;
}

export default function InstallHint() {
  const [mode, setMode] = useState<Mode>(null);
  useEffect(() => {
    const update = () => {
      let hidden = false;
      try { hidden = localStorage.getItem(KEY) === "no"; } catch {}
      const m = pickMode();
      setMode(m === "desktop-site" ? m : hidden ? null : m);
    };
    update();
    addEventListener("installready", update);
    addEventListener("appinstalled", () => setMode(null));
    return () => removeEventListener("installready", update);
  }, []);
  if (!mode) return null;
  const close = () => { try { localStorage.setItem(KEY, "no"); } catch {} setMode(null); };
  const install = async () => {
    const p = (window as any).__installPrompt;
    if (!p) return setMode("android-menu");
    p.prompt();
    const r = await p.userChoice.catch(() => null);
    (window as any).__installPrompt = null;
    if (r?.outcome === "accepted") setMode(null);
  };
  return (
    <div className="install card">
      <b className="install-title">{mode === "desktop-site" ? "Your phone is showing the computer version" : "Use the studio like an app"}</b>
      {mode === "desktop-site" && <p>That's why everything looks tiny. In Chrome, tap the <b>⋮</b> menu (top right) and untick <b>Desktop site</b>.</p>}
      {mode === "android-button" && <p>Add it to your home screen and it opens full screen, with no browser bar.</p>}
      {mode === "android-menu" && <p>In Chrome, tap the <b>⋮</b> menu (top right), then <b>Add to home screen</b> and <b>Install</b>. Then open it from the new Studio icon.</p>}
      {mode === "iphone" && <p>In Safari, tap the <b>Share</b> button (the square with the arrow), then <b>Add to Home Screen</b>, then <b>Add</b>. Open it from the new Studio icon.</p>}
      {mode === "iphone-other" && <p>Tap the <b>Share</b> button (in Chrome it's at the right end of the address bar), then <b>Add to Home Screen</b>, then <b>Add</b>. Open it from the new Studio icon.</p>}
      <div className="row">
        {mode === "android-button" && <button onClick={install}>Install app</button>}
        {mode !== "desktop-site" && <button className="light" onClick={close}>Not now</button>}
      </div>
    </div>
  );
}
