import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { db, getSetting, now, setSetting, workspace } from "@/lib/db";
import { allowedEndpoint, D1ish, LEADS, readPrefs, sendPush, Sub, vapidPublicKey } from "@/lib/pushCore";
import { b64url } from "@/lib/sealCore";

/** Post reminders: the phones that get them, and when they go out. Owner only. */
async function handleGET(req: Request) {
  if ((await whoIs(req)) !== "owner") return deny();
  const d = (await db()) as unknown as D1ish;
  const devices = (await d.prepare(`SELECT id, endpoint, label, created_at FROM push_subs WHERE workspace_id = ? ORDER BY created_at`).bind(workspace()).all()).results;
  return Response.json({
    publicKey: await vapidPublicKey(d),
    prefs: readPrefs(await getSetting("reminders")),
    timezone: (await getSetting("timezone")) || "America/Chicago",
    devices,
  });
}

async function handlePOST(req: Request) {
  if ((await whoIs(req)) !== "owner") return deny();
  const a = await req.json().catch(() => ({}));
  const d = (await db()) as unknown as D1ish;
  const ws = workspace();
  const origin = new URL(req.url).origin;

  if (a.action === "subscribe") {
    const s = a.sub || {};
    const endpoint = typeof s.endpoint === "string" ? s.endpoint : "";
    const p256dh = typeof s.keys?.p256dh === "string" ? s.keys.p256dh : "";
    const auth = typeof s.keys?.auth === "string" ? s.keys.auth : "";
    if (!allowedEndpoint(endpoint) || endpoint.length > 1000) return Response.json({ error: "This browser's notification service isn't one the studio knows." }, { status: 400 });
    if (!/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,32}$/.test(auth)) return Response.json({ error: "The phone sent incomplete notification keys. Try again." }, { status: 400 });
    const label = typeof a.label === "string" ? a.label.slice(0, 60) : "";
    const id = b64url(crypto.getRandomValues(new Uint8Array(12)));
    await d.prepare(
      `INSERT INTO push_subs (id, workspace_id, endpoint, p256dh, auth, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, workspace_id = excluded.workspace_id`,
    ).bind(id, ws, endpoint, p256dh, auth, label, now()).run();
    // The push services want a contact address for the sender: the studio's own web address.
    await setSetting("site_origin", origin);
    return Response.json({ ok: true });
  }

  if (a.action === "remove") {
    if (typeof a.endpoint === "string") await d.prepare(`DELETE FROM push_subs WHERE workspace_id = ? AND endpoint = ?`).bind(ws, a.endpoint).run();
    if (typeof a.id === "string") await d.prepare(`DELETE FROM push_subs WHERE workspace_id = ? AND id = ?`).bind(ws, a.id).run();
    return Response.json({ ok: true });
  }

  if (a.action === "prefs") {
    const lead = Number(a.lead);
    if (!LEADS.includes(lead)) return Response.json({ error: "Pick when to be reminded" }, { status: 400 });
    const prefs = readPrefs(JSON.stringify({ lead, dayTime: a.dayTime }));
    await setSetting("reminders", JSON.stringify(prefs));
    return Response.json({ prefs });
  }

  if (a.action === "test") {
    const subs = (await d.prepare(`SELECT id, endpoint, p256dh, auth, label FROM push_subs WHERE workspace_id = ?${typeof a.endpoint === "string" ? " AND endpoint = ?" : ""}`)
      .bind(...[ws, a.endpoint].filter((x) => typeof x === "string")).all<Sub>()).results;
    if (!subs.length) return Response.json({ error: "Turn on reminders on this device first." }, { status: 400 });
    await setSetting("site_origin", origin);
    const results = [];
    for (const s of subs) {
      results.push(await sendPush(d, s, { title: "Reminders are on", body: "This is how your studio will tell you it's time to post.", url: "/#post", tag: "test" }, origin));
    }
    const ok = results.every((r) => r >= 200 && r < 300);
    return ok ? Response.json({ ok: true }) : Response.json({ error: `The notification service answered ${results.join(", ")}. Turn reminders off and on again on this device.` }, { status: 502 });
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}

export const GET = guard(handleGET);
export const POST = guard(handlePOST);
