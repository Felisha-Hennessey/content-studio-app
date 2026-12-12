import { tryPassword, whoIs } from "@/lib/auth";
import { makeCode, redirectAllowed } from "@/lib/oauth";

// The page Claude opens when you tap Connect: enter your studio password, tap Allow.
const FIELDS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(body: string, status = 200) {
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect Claude</title><style>
body{margin:0;font:17px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f6f5f2;color:#1d1d1f}
main{max-width:440px;margin:0 auto;padding:32px 18px}.card{background:#fff;border-radius:16px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h1{font-size:22px;margin:0 0 12px}p{margin:0 0 12px}.muted{color:#6e6e73;font-size:15px}.err{color:#b3261e}
input{width:100%;box-sizing:border-box;padding:13px;border-radius:10px;border:1px solid #ccc;font:inherit;margin:4px 0 14px}
button{width:100%;border:0;border-radius:12px;padding:14px;font:inherit;font-weight:600;background:#1d1d1f;color:#fff}
ul{padding-left:20px;margin:0 0 14px}</style></head><body><main><div class="card">${body}</div></main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
  );
}

function problem(p: Record<string, string>): string | null {
  if (p.response_type !== "code") return "This sign-in link is missing a piece (response_type). Go back to Claude and tap Connect again.";
  if (!p.client_id) return "This sign-in link is missing a piece (client_id). Go back to Claude and tap Connect again.";
  if (!p.redirect_uri || !redirectAllowed(p.redirect_uri)) return "Only Claude can connect to this studio.";
  if (!p.code_challenge || p.code_challenge_method !== "S256") return "This sign-in link is missing its security check (PKCE). Go back to Claude and tap Connect again.";
  return null;
}

async function form(p: Record<string, string>, owner: boolean, err = "") {
  const hidden = FIELDS.filter((k) => p[k]).map((k) => `<input type="hidden" name="${k}" value="${esc(p[k])}">`).join("");
  const host = new URL(p.redirect_uri).host;
  return page(`<h1>Connect Claude to your Content Studio?</h1>
<p>Claude chats will be able to:</p>
<ul><li>see your posts and calendar</li><li>add posts and fill in captions, dates and notes</li><li>upload finished videos and photos into a post</li></ul>
<p class="muted">Claude never posts to your social accounts. You can disconnect any time in the studio (Files tab).</p>
<form method="post">${hidden}
${owner ? "" : `<label class="muted" for="pw">Your studio password</label><input id="pw" type="password" name="password" autocomplete="current-password" autofocus required>`}
${err ? `<p class="err">${esc(err)}</p>` : ""}
<button>Allow</button></form>
<p class="muted" style="margin-top:12px">You'll go back to ${esc(host)}.</p>`);
}

function params(src: URLSearchParams): Record<string, string> {
  const p: Record<string, string> = {};
  for (const k of FIELDS) p[k] = (src.get(k) || "").slice(0, 2000);
  return p;
}

export async function GET(req: Request) {
  const p = params(new URL(req.url).searchParams);
  const why = problem(p);
  if (why) return page(`<h1>Can't connect</h1><p>${esc(why)}</p>`, 400);
  return form(p, (await whoIs(req)) === "owner");
}

export async function POST(req: Request) {
  const f = new URLSearchParams(await req.text());
  const p = params(f);
  const why = problem(p);
  if (why) return page(`<h1>Can't connect</h1><p>${esc(why)}</p>`, 400);
  const owner = (await whoIs(req)) === "owner";
  if (!owner) {
    let r: Awaited<ReturnType<typeof tryPassword>> = { ok: false, status: 500, error: "" };
    try { r = await tryPassword(req, f.get("password") || ""); } catch {}
    if (!r.ok) return form(p, false, r.status === 429 ? r.error : "That password didn't match. Try again.");
  }
  const code = await makeCode({ client_id: p.client_id, redirect_uri: p.redirect_uri, code_challenge: p.code_challenge });
  const back = new URL(p.redirect_uri);
  back.searchParams.set("code", code);
  if (p.state) back.searchParams.set("state", p.state);
  return new Response(null, { status: 302, headers: { Location: back.toString(), "Cache-Control": "no-store" } });
}
