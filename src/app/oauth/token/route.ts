import { issueTokens, pkceOk, readCode, readRefresh } from "@/lib/oauth";

const bad = (error: string, error_description: string, status = 400) =>
  Response.json({ error, error_description }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  let f: URLSearchParams;
  const type = req.headers.get("content-type") || "";
  try {
    f = type.includes("application/json")
      ? new URLSearchParams(Object.entries(await req.json()).map(([k, v]) => [k, String(v)]))
      : new URLSearchParams(await req.text());
  } catch {
    return bad("invalid_request", "Unreadable request");
  }
  try {
    const grant = f.get("grant_type");
    if (grant === "authorization_code") {
      const c = await readCode(f.get("code") || "");
      if (!c) return bad("invalid_grant", "Sign-in code expired or not valid. Try connecting again.");
      if (f.get("client_id") && f.get("client_id") !== c.client_id) return bad("invalid_grant", "Code was made for another app");
      if (f.get("redirect_uri") && f.get("redirect_uri") !== c.redirect_uri) return bad("invalid_grant", "Redirect address doesn't match");
      if (!(await pkceOk(f.get("code_verifier") || "", c.code_challenge))) return bad("invalid_grant", "PKCE check failed");
      return Response.json(await issueTokens(c.client_id), { headers: { "Cache-Control": "no-store" } });
    }
    if (grant === "refresh_token") {
      const t = await readRefresh(f.get("refresh_token") || "");
      if (!t) return bad("invalid_grant", "Please connect Claude to the studio again");
      return Response.json(await issueTokens(t.c), { headers: { "Cache-Control": "no-store" } });
    }
    return bad("unsupported_grant_type", "Only authorization_code and refresh_token");
  } catch (e: any) {
    return bad("server_error", String(e?.message || e).slice(0, 200), 500);
  }
}
