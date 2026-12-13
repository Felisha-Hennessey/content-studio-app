import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { addDays } from "@/lib/evergreen";
import { studioToday } from "@/lib/db";
import { bioCounts, cleanBio, getBio, saveBio } from "@/lib/bio";

/** The link-in-bio page's content, for the editor in the studio (signed-in only). */
async function handleGET(req: Request) {
  if (!(await whoIs(req))) return deny();
  const since = addDays(await studioToday(), -29);
  return Response.json({ bio: await getBio(), counts: await bioCounts(since), url: `${new URL(req.url).origin}/links` });
}

async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const a = await req.json().catch(() => ({}));
  try {
    const bio = cleanBio(a, await getBio());
    await saveBio(bio);
    return Response.json({ bio });
  } catch (e: any) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}

export const GET = guard(handleGET);
export const POST = guard(handlePOST);
