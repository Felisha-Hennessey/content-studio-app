// Works on both Node (Vercel) and Cloudflare Workers: Web Crypto only.
import { env } from "./r2";
import { db } from "./db";
import { b64url, hmacWith, loadSecret, safeEqual, sealWith, unsealWith } from "./sealCore";

export { b64url, safeEqual };

const enc = new TextEncoder();
let secret: Promise<string> | null = null;

/** SESSION_SECRET, or a random one the app made and keeps in the database. */
export function signingSecret(): Promise<string> {
  if (!secret) secret = db().then((d) => loadSecret(process.env.SESSION_SECRET, d as any)).catch((e) => { secret = null; throw e; });
  return secret;
}

async function hmac(data: string): Promise<string> {
  return hmacWith(await signingSecret(), data);
}

/** Signed, expiring blob: used for Claude connector sign-in codes and tokens. */
export async function seal(kind: string, data: Record<string, unknown>, seconds: number): Promise<string> {
  return sealWith(await signingSecret(), kind, data, Date.now() + seconds * 1000);
}

/** Same, with an exact expiry time (ms). */
export async function sealUntil(kind: string, data: Record<string, unknown>, expMs: number): Promise<string> {
  return sealWith(await signingSecret(), kind, data, expMs);
}

export async function unseal<T = Record<string, any>>(kind: string, token: string): Promise<T | null> {
  return unsealWith<T>(await signingSecret(), kind, token);
}

export const COOKIE = "cs_session";

export async function sessionValue(): Promise<string> {
  return hmac("session:v1");
}

export async function checkPassword(pw: string): Promise<boolean> {
  return safeEqual(pw, env("APP_PASSWORD"));
}

// Slow down password guessing: 10 wrong tries per address per 15 minutes,
// and 60 wrong tries in total per hour, then the door stays shut until the
// window passes. Right passwords don't count.
const PER_IP = 10, IP_WINDOW = 15 * 60_000, ALL = 60, ALL_WINDOW = 60 * 60_000;

export type LoginResult = { ok: true } | { ok: false; error: string; status: number };

export async function tryPassword(req: Request, pw: unknown): Promise<LoginResult> {
  const d = await db();
  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim().slice(0, 64);
  const t = Date.now();
  const ipKey = `ip:${ip}:${Math.floor(t / IP_WINDOW)}`, allKey = `all:${Math.floor(t / ALL_WINDOW)}`;
  const count = async (k: string) => (await d.prepare(`SELECT n FROM login_failures WHERE k = ?`).bind(k).first<{ n: number }>())?.n || 0;
  const locked = { ok: false as const, status: 429, error: "Too many wrong passwords. Wait 15 minutes and try again." };
  if ((await count(ipKey)) >= PER_IP || (await count(allKey)) >= ALL) return locked;
  const { licenseRequired } = await import("./license");
  if (licenseRequired() && env("APP_PASSWORD").length < 10) {
    return { ok: false, status: 400, error: "Your studio password is too short to be safe. In Cloudflare, open Workers & Pages, then content-studio, Settings, Variables and Secrets, and set APP_PASSWORD to at least 12 characters. Then try again." };
  }
  if (typeof pw === "string" && pw && (await checkPassword(pw))) return { ok: true };
  const bump = `INSERT INTO login_failures (k, n, at) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = n + 1`;
  await d.batch([d.prepare(bump).bind(ipKey, t), d.prepare(bump).bind(allKey, t), d.prepare(`DELETE FROM login_failures WHERE at < ?`).bind(t - 2 * ALL_WINDOW)]);
  return { ok: false, status: 401, error: "Wrong password" };
}

/** Ticket = short-lived pass the owner copies into a Claude chat. scope: "claude" */
export async function makeTicket(hours: number): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ s: "claude", exp: Date.now() + hours * 3600_000 })));
  return `${payload}.${await hmac("ticket:" + payload)}`;
}

async function checkTicket(t: string): Promise<boolean> {
  const [payload, sig] = t.split(".");
  if (!payload || !sig) return false;
  if (!safeEqual(sig, await hmac("ticket:" + payload))) return false;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return json.s === "claude" && typeof json.exp === "number" && json.exp > Date.now();
  } catch {
    return false;
  }
}

export type Who = "owner" | "claude" | null;

/** Who is asking, and whether the studio is activated (license). Locked studios answer null. */
export async function whoIs(req: Request): Promise<Who> {
  const who = await signedIn(req);
  if (!who) return null;
  const { licensed } = await import("./license");
  return (await licensed()) ? who : null;
}

/** Who is asking, ignoring the license gate. */
export async function signedIn(req: Request): Promise<Who> {
  const cookie = req.headers.get("cookie") || "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (m && safeEqual(m[1], await sessionValue())) return "owner";
  const auth = req.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ") && (await checkTicket(auth.slice(7).trim()))) return "claude";
  return null;
}

export function deny() {
  return Response.json({ error: "Not signed in" }, { status: 401 });
}
