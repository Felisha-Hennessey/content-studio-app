import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { getSetting, setSetting } from "@/lib/db";
import { DEFAULT_LOOK, isLook } from "@/lib/themes";

/** The studio's look, saved once so every phone and computer shows the same one. */
async function handleGET(req: Request) {
  if (!(await whoIs(req))) return deny();
  const v = await getSetting("look");
  return Response.json({ look: isLook(v) ? v : DEFAULT_LOOK });
}

async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { look } = await req.json().catch(() => ({}));
  if (!isLook(look)) return Response.json({ error: "Unknown look" }, { status: 400 });
  await setSetting("look", look);
  return Response.json({ look });
}

export const GET = guard(handleGET);
export const POST = guard(handlePOST);
