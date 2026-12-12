import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { reorderByDates } from "@/lib/db";

// Grid drag: the posts keep the same set of dates, handed out in the new order.
async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { ids } = await req.json().catch(() => ({}));
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) return Response.json({ error: "Missing ids" }, { status: 400 });
  await reorderByDates(ids);
  return Response.json({ ok: true });
}

export const POST = guard(handlePOST);
