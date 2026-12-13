// The Worker's front door. Two kinds of request skip Next.js and go straight
// to the R2 binding, so big files stream through without being copied:
//   PUT  /media-part?n=N&t=TOKEN   one part of an upload (built-in storage)
//   GET  /media/NAME?t=TOKEN       read a file, with Range support (videos)
// Tokens are signed by the app (src/lib/store.ts) and expire. Everything else
// goes to the Next.js app built by OpenNext.
// @ts-ignore: built by `opennextjs-cloudflare build`
import { default as handler } from "./.open-next/worker.js";
import { loadSecret, unsealWith } from "./src/lib/sealCore";
import { runReminders } from "./src/lib/pushCore";

type Env = { MEDIA?: any; DB: any; SESSION_SECRET?: string; WORKSPACE_ID?: string; [k: string]: unknown };

let secret: Promise<string> | null = null;
function getSecret(env: Env) {
  if (!secret) secret = loadSecret(env.SESSION_SECRET, env.DB).catch((e) => { secret = null; throw e; });
  return secret;
}

const text = (msg: string, status: number) => new Response(msg, { status, headers: { "content-type": "text/plain", "cache-control": "no-store" } });

let partsTable: Promise<unknown> | null = null;

async function putPart(req: Request, env: Env, url: URL): Promise<Response> {
  const tok = await unsealWith<{ key: string; u: string }>(await getSecret(env), "part", url.searchParams.get("t") || "");
  if (!tok) return text("This upload link has expired. Start the upload again.", 403);
  const n = Number(url.searchParams.get("n"));
  if (!Number.isInteger(n) || n < 1 || n > 10000) return text("Bad part number", 400);
  if (!req.body || !req.headers.get("content-length")) return text("Missing file data (Content-Length)", 411);
  const up = env.MEDIA.resumeMultipartUpload(tok.key, tok.u);
  const part = await up.uploadPart(n, req.body);
  if (!partsTable) partsTable = env.DB.prepare(`CREATE TABLE IF NOT EXISTS upload_parts (upload_id TEXT NOT NULL, key TEXT NOT NULL, part INTEGER NOT NULL, etag TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (upload_id, part))`).run();
  await partsTable;
  await env.DB.prepare(`INSERT OR REPLACE INTO upload_parts (upload_id, key, part, etag, size, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(tok.u, tok.key, n, part.etag, Number(req.headers.get("content-length")), new Date().toISOString()).run();
  return new Response(null, { status: 200, headers: { ETag: part.etag, "Access-Control-Expose-Headers": "ETag", "cache-control": "no-store" } });
}

async function getMedia(req: Request, env: Env, url: URL): Promise<Response> {
  const tok = await unsealWith<{ key: string; dl?: string; exp: number }>(await getSecret(env), "get", url.searchParams.get("t") || "");
  if (!tok) return text("This link has expired. Open the post again for a fresh one.", 403);
  const obj = req.method === "HEAD"
    ? await env.MEDIA.head(tok.key)
    : await env.MEDIA.get(tok.key, { range: req.headers, onlyIf: req.headers });
  if (!obj) return text("File not found", 404);
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set("etag", obj.httpEtag);
  h.set("accept-ranges", "bytes");
  h.set("cache-control", `private, max-age=${Math.max(0, Math.floor((tok.exp - Date.now()) / 1000) - 600)}`);
  h.set("x-content-type-options", "nosniff");
  if (tok.dl) h.set("content-disposition", `attachment; filename="${tok.dl.replace(/[^\w.\- ]+/g, "_")}"`);
  if (req.method === "HEAD") { h.set("content-length", String(obj.size)); return new Response(null, { headers: h }); }
  if (!("body" in obj) || !obj.body) return new Response(null, { status: 304, headers: h });
  const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (r && req.headers.has("range")) {
    const start = r.suffix !== undefined ? obj.size - r.suffix : r.offset || 0;
    const len = r.suffix !== undefined ? r.suffix : r.length ?? obj.size - start;
    h.set("content-range", `bytes ${start}-${start + len - 1}/${obj.size}`);
    h.set("content-length", String(len));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set("content-length", String(obj.size));
  return new Response(obj.body, { headers: h });
}

export default {
  async fetch(req: Request, env: Env, ctx: any): Promise<Response> {
    const url = new URL(req.url);
    if (env.MEDIA) {
      try {
        if (url.pathname === "/media-part" && req.method === "PUT") return await putPart(req, env, url);
        if (url.pathname.startsWith("/media/") && (req.method === "GET" || req.method === "HEAD")) return await getMedia(req, env, url);
      } catch (e: any) {
        console.error("media route failed", e?.message);
        return text(`Storage error: ${String(e?.message || e).slice(0, 200)}`, 500);
      }
    }
    return handler.fetch(req, env, ctx);
  },
  // Every minute (see "triggers" in wrangler.jsonc): send post reminders that are due.
  async scheduled(_event: unknown, env: Env, ctx: any): Promise<void> {
    ctx.waitUntil(
      runReminders(env.DB, env.WORKSPACE_ID?.trim() || "main").catch((e) => {
        // Before the studio is first opened the tables don't exist yet: nothing to do.
        if (!/no such table/i.test(String(e?.message))) console.error("reminders failed", e?.message);
      }),
    );
  },
};
