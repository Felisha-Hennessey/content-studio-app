import { guard } from "@/lib/r2";
import { COOKIE, sessionValue, tryPassword } from "@/lib/auth";
import { setSetting } from "@/lib/db";

async function handlePOST(req: Request) {
  const { password, tz } = await req.json().catch(() => ({}));
  const r = await tryPassword(req, password);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  // Remember the owner's time zone so "today" matches their phone.
  if (typeof tz === "string" && tz.length < 64) {
    try { new Intl.DateTimeFormat("en-CA", { timeZone: tz }); await setSetting("timezone", tz); } catch {}
  }
  const res = Response.json({ ok: true });
  res.headers.append(
    "Set-Cookie",
    `${COOKIE}=${await sessionValue()}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}`,
  );
  return res;
}

export const POST = guard(handlePOST);
