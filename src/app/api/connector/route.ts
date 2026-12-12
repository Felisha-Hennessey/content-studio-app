import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { disconnectAll, lastUsed, mcpUrl } from "@/lib/oauth";

// Owner only: the connector address to paste into Claude, and a way to cut every chat off.
async function handleGET(req: Request) {
  if ((await whoIs(req)) !== "owner") return deny();
  return Response.json({ url: mcpUrl(new URL(req.url).origin), last_used: await lastUsed() });
}

async function handlePOST(req: Request) {
  if ((await whoIs(req)) !== "owner") return deny();
  const b = await req.json().catch(() => ({}));
  if (b.disconnect) await disconnectAll();
  return Response.json({ ok: true });
}

export const GET = guard(handleGET);
export const POST = guard(handlePOST);
