// Sign-in for the Claude connector (OAuth 2.1 with PKCE, no stored secrets).
// Codes and tokens are signed blobs (see seal/unseal). "Disconnect Claude" in the
// dashboard bumps a generation number, which cancels every token at once.
import { seal, unseal } from "./auth";
import { getSetting, setSetting } from "./db";

export const SCOPE = "studio";
const ACCESS_SECONDS = 3600; // 1 hour; Claude refreshes on its own
const REFRESH_SECONDS = 180 * 24 * 3600; // 180 days of not having to sign in again
const CODE_SECONDS = 300;

/** Where the sign-in may send its code back: Claude's apps, and Claude Code on this computer. */
export function redirectAllowed(uri: string): boolean {
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.protocol === "https:" && ["claude.ai", "claude.com"].includes(u.hostname) && u.pathname === "/api/mcp/auth_callback") return true;
  if (u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname)) return true;
  const extra = (process.env.CONNECTOR_REDIRECTS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return extra.some((e) => uri === e);
}

export const mcpUrl = (origin: string) => `${origin}/mcp`;

export function resourceMetadata(origin: string) {
  return {
    resource: mcpUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Content Studio",
  };
}

export function serverMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    scopes_supported: [SCOPE],
  };
}

async function generation(): Promise<string> {
  return (await getSetting("claude_generation")) || "1";
}

export async function disconnectAll(): Promise<void> {
  const g = Number(await generation()) || 1;
  await setSetting("claude_generation", String(g + 1));
  await setSetting("claude_last_used", "");
}

export async function makeCode(c: { client_id: string; redirect_uri: string; code_challenge: string; resource?: string }) {
  return seal("oauth_code", c, CODE_SECONDS);
}

export async function readCode(code: string) {
  return unseal<{ client_id: string; redirect_uri: string; code_challenge: string }>("oauth_code", code);
}

export async function issueTokens(client_id: string) {
  const g = await generation();
  return {
    access_token: await seal("oauth_access", { g, c: client_id }, ACCESS_SECONDS),
    token_type: "Bearer",
    expires_in: ACCESS_SECONDS,
    refresh_token: await seal("oauth_refresh", { g, c: client_id }, REFRESH_SECONDS),
    scope: SCOPE,
  };
}

export async function readRefresh(token: string) {
  const t = await unseal<{ g: string; c: string }>("oauth_refresh", token);
  return t && t.g === (await generation()) ? t : null;
}

export async function checkAccess(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const t = await unseal<{ g: string }>("oauth_access", auth.slice(7).trim());
  if (!t || t.g !== (await generation())) return false;
  // Remember roughly when Claude last used it (once an hour at most), for the dashboard.
  const last = await getSetting("claude_last_used");
  if (!last || Date.now() - Date.parse(last) > 3600_000) await setSetting("claude_last_used", new Date().toISOString());
  return true;
}

export async function lastUsed(): Promise<string | null> {
  return (await getSetting("claude_last_used")) || null;
}

/** PKCE S256: base64url(sha256(verifier)) must equal the challenge. */
export async function pkceOk(verifier: string, challenge: string): Promise<boolean> {
  if (!verifier || verifier.length < 43 || verifier.length > 128) return false;
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  let s = "";
  for (const b of h) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") === challenge;
}
