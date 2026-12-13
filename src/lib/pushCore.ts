// Phone notifications (Web Push), with no outside service and nothing for the
// owner to set up: the studio makes its own VAPID key pair on first use and
// keeps it in the database. Works on Android (Chrome, Samsung Internet) and on
// iPhone/iPad for the home-screen app (iOS 16.4+).
//
// Shared by the Next app (turn on, send a test) and worker.ts (the every-minute
// reminder check), so it only uses Web Crypto and a D1 handle.
import { b64url } from "./sealCore";

type Stmt = {
  bind(...v: unknown[]): Stmt;
  all<T = any>(): Promise<{ results: T[] }>;
  first<T = any>(): Promise<T | null>;
  run(): Promise<any>;
};
export type D1ish = { prepare(sql: string): Stmt; batch(s: Stmt[]): Promise<unknown> };

const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
export const unb64 = (s: string): Bytes =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const cat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

export const PUSH_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS push_subs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  // One row per reminder sent, so each post's reminder goes out once (a new time = a new reminder).
  `CREATE TABLE IF NOT EXISTS reminders_sent (
    workspace_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    at TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, post_id, at)
  )`,
];

// ---------- The studio's own VAPID keys ----------

type Vapid = { pub: string; jwk: JsonWebKey };

async function loadVapid(d: D1ish): Promise<Vapid> {
  const q = `SELECT value FROM settings WHERE workspace_id = '_system' AND name = 'vapid'`;
  const got = await d.prepare(q).bind().first<{ value: string }>();
  if (got?.value) return JSON.parse(got.value);
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = b64url(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  await d.prepare(`INSERT OR IGNORE INTO settings (workspace_id, name, value) VALUES ('_system', 'vapid', ?)`).bind(JSON.stringify({ pub, jwk })).run();
  // Another request may have won the race; use whatever was stored.
  return JSON.parse((await d.prepare(q).bind().first<{ value: string }>())!.value);
}

/** The public key phones need to subscribe (base64url). */
export async function vapidPublicKey(d: D1ish): Promise<string> {
  return (await loadVapid(d)).pub;
}

/**
 * The signed "who is sending" token for one push service. Kept for 12 hours
 * (Apple asks for no more than one new token an hour per service).
 */
async function vapidHeader(d: D1ish, endpoint: string, subject: string): Promise<string> {
  const v = await loadVapid(d);
  const aud = new URL(endpoint).origin;
  const name = `vapidjwt:${aud}`;
  const row = await d.prepare(`SELECT value FROM settings WHERE workspace_id = '_system' AND name = ?`).bind(name).first<{ value: string }>();
  const now = Math.floor(Date.now() / 1000);
  if (row?.value) {
    const c = JSON.parse(row.value);
    if (c.exp - now > 3600 && c.sub === subject) return `vapid t=${c.jwt}, k=${v.pub}`;
  }
  const exp = now + 12 * 3600;
  const head = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64url(enc.encode(JSON.stringify({ aud, exp, sub: subject })));
  const key = await crypto.subtle.importKey("jwk", v.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${body}`)));
  const jwt = `${head}.${body}.${b64url(sig)}`;
  await d.prepare(`INSERT INTO settings (workspace_id, name, value) VALUES ('_system', ?, ?) ON CONFLICT (workspace_id, name) DO UPDATE SET value = excluded.value`)
    .bind(name, JSON.stringify({ jwt, exp, sub: subject })).run();
  return `vapid t=${jwt}, k=${v.pub}`;
}

// ---------- Message encryption (RFC 8291, aes128gcm) ----------

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** Encrypts a message so only the phone that subscribed can read it. */
export async function encryptPayload(plain: Bytes, p256dh: string, auth: string): Promise<Bytes> {
  const uaPub = unb64(p256dh), secret = unb64(auth);
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const local = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPub = new Uint8Array((await crypto.subtle.exportKey("raw", local.publicKey)) as ArrayBuffer);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as any, local.privateKey, 256));
  const ikm = await hkdf(secret, shared, cat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, cat(plain, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, sealed);
}

// ---------- Sending ----------

/** Push services phones use. Anything else is refused, so the studio only ever calls these. */
export function allowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || u.port) return false;
    const h = u.hostname;
    return h === "fcm.googleapis.com" || h === "android.googleapis.com" || h.endsWith(".push.apple.com")
      || h.endsWith(".push.services.mozilla.com") || h.endsWith(".notify.windows.com");
  } catch { return false; }
}

export type Sub = { id: string; endpoint: string; p256dh: string; auth: string; label: string };
export type Note = { title: string; body: string; url: string; tag?: string };

/** Sends one notification. Returns the push service's status; a dead subscription (404/410) is removed. */
export async function sendPush(d: D1ish, sub: Sub, note: Note, subject: string): Promise<number> {
  if (!allowedEndpoint(sub.endpoint)) return 400;
  const body = await encryptPayload(enc.encode(JSON.stringify(note)), sub.p256dh, sub.auth);
  const r = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidHeader(d, sub.endpoint, subject),
      TTL: String(6 * 3600),
      Urgency: "high",
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
    },
    body,
  });
  if (r.status === 404 || r.status === 410) await d.prepare(`DELETE FROM push_subs WHERE id = ?`).bind(sub.id).run();
  if (r.status >= 400) console.error("push failed", r.status, (await r.text().catch(() => "")).slice(0, 200));
  return r.status;
}

// ---------- The reminder check (runs every minute from worker.ts) ----------

export type ReminderPrefs = { lead: number; dayTime: string };
export const DEFAULT_PREFS: ReminderPrefs = { lead: 0, dayTime: "09:00" };
export const LEADS = [0, 15, 60];
export function readPrefs(raw: string | null | undefined): ReminderPrefs {
  try {
    const j = JSON.parse(raw || "{}");
    return {
      lead: LEADS.includes(j.lead) ? j.lead : DEFAULT_PREFS.lead,
      dayTime: typeof j.dayTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(j.dayTime) ? j.dayTime : DEFAULT_PREFS.dayTime,
    };
  } catch { return DEFAULT_PREFS; }
}

/** "YYYY-MM-DDTHH:MM" for a moment, in a time zone. */
export function localStamp(ms: number, zone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** When a post's reminder is due (studio time): its time, or the day's reminder time for date-only posts. */
export const dueAt = (scheduled: string, prefs: ReminderPrefs) =>
  scheduled.length === 10 ? `${scheduled}T${prefs.dayTime}` : scheduled.slice(0, 16);

/** Sends the reminders that are due now. Missed by more than 30 minutes = skipped (e.g. right after turning reminders on). */
export async function runReminders(d: D1ish, ws: string, nowMs = Date.now()): Promise<number> {
  const subs = (await d.prepare(`SELECT id, endpoint, p256dh, auth, label FROM push_subs WHERE workspace_id = ?`).bind(ws).all<Sub>()).results;
  if (!subs.length) return 0;
  const rows = (await d.prepare(`SELECT name, value FROM settings WHERE workspace_id IN (?, '_system') AND name IN ('timezone', 'reminders', 'site_origin')`).bind(ws).all<{ name: string; value: string }>()).results;
  const get = (n: string) => rows.find((r) => r.name === n)?.value;
  let zone = get("timezone") || "America/Chicago";
  try { new Intl.DateTimeFormat("en-CA", { timeZone: zone }); } catch { zone = "America/Chicago"; }
  const prefs = readPrefs(get("reminders"));
  const origin = get("site_origin") || "";
  const upto = localStamp(nowMs + prefs.lead * 60_000, zone);
  const from = localStamp(nowMs + (prefs.lead - 30) * 60_000, zone);
  const posts = (await d.prepare(
    `SELECT id, title, status, kind, scheduled_at FROM posts WHERE workspace_id = ? AND status != 'posted' AND scheduled_at >= ? AND scheduled_at <= ?`,
  ).bind(ws, from.slice(0, 10), upto + "~").all<{ id: string; title: string; status: string; kind: string; scheduled_at: string }>()).results;
  let sent = 0;
  for (const p of posts) {
    const due = dueAt(p.scheduled_at, prefs);
    if (due < from || due > upto) continue;
    const claim: any = await d.prepare(`INSERT OR IGNORE INTO reminders_sent (workspace_id, post_id, at, sent_at) VALUES (?, ?, ?, ?)`).bind(ws, p.id, due, nowMs).run();
    if (claim?.meta && claim.meta.changes === 0) continue; // already sent
    const name = p.title.trim() || `Your ${p.kind === "story" ? "story" : p.kind}`;
    const when = prefs.lead ? `Coming up at ${clock(due.slice(11))}` : "Time to post";
    const note: Note = {
      title: `${when}: ${name}`.slice(0, 120),
      body: p.status === "ready" ? "Tap to open it, save the files and copy the caption." : "Heads up: it isn't marked Ready yet. Tap to open it.",
      url: `/#ready=${p.id}`,
      tag: `post-${p.id}`,
    };
    for (const s of subs) { await sendPush(d, s, note, origin || "mailto:studio@example.com").catch((e) => console.error("push error", e?.message)); }
    sent++;
  }
  if (new Date(nowMs).getUTCMinutes() === 0) await d.prepare(`DELETE FROM reminders_sent WHERE sent_at < ?`).bind(nowMs - 14 * 86400_000).run();
  return sent;
}
