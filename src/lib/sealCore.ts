// Signed, expiring blobs (HMAC-SHA256, Web Crypto only). Shared by the Next app
// and the small Worker front door (worker.ts), which serves media without Next.
const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function hmacWith(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))));
}

export async function sealWith(secret: string, kind: string, data: Record<string, unknown>, expMs: number): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ ...data, k: kind, exp: expMs })));
  return `${payload}.${await hmacWith(secret, kind + ":" + payload)}`;
}

export async function unsealWith<T = Record<string, any>>(secret: string, kind: string, token: string): Promise<T | null> {
  const [payload, sig, extra] = (token || "").split(".");
  if (!payload || !sig || extra !== undefined) return null;
  if (!safeEqual(sig, await hmacWith(secret, kind + ":" + payload))) return null;
  try {
    const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
    if (json.k !== kind || typeof json.exp !== "number" || json.exp <= Date.now()) return null;
    return json as T;
  } catch {
    return null;
  }
}

type D1ish = { prepare(sql: string): { bind(...v: unknown[]): { first<T = any>(): Promise<T | null>; run(): Promise<unknown> } } };

/**
 * The signing secret: SESSION_SECRET if the owner set one, otherwise a random
 * one made on first use and kept in the database (so buyers never have to
 * invent one). Changing it signs everyone out.
 */
export async function loadSecret(fromEnv: string | undefined, d: D1ish): Promise<string> {
  const v = fromEnv?.trim();
  if (v) return v;
  const q = `SELECT value FROM settings WHERE workspace_id = '_system' AND name = 'secret'`;
  const got = await d.prepare(q).bind().first<{ value: string }>();
  if (got?.value) return got.value;
  const fresh = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await d.prepare(`INSERT OR IGNORE INTO settings (workspace_id, name, value) VALUES ('_system', 'secret', ?)`).bind(fresh).run();
  // Another request may have won the race; use whatever was stored.
  return (await d.prepare(q).bind().first<{ value: string }>())?.value || fresh;
}

/** Media links stay the same for a few hours, so phones can cache pictures. */
export function stableExpiry(hours: number): number {
  const block = 6 * 3600_000;
  return (Math.floor(Date.now() / block) + Math.ceil((hours * 3600_000) / block) + 1) * block;
}
