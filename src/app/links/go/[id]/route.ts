import { getBio, countBio } from "@/lib/bio";
import { studioToday } from "@/lib/db";
import { licensed } from "@/lib/license";

type Ctx = { params: Promise<{ id: string }> };

/** A tap on a link-in-bio button: count it, then go to the saved address (only addresses on the page, never one from the request). */
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bio = await getBio().catch(() => null);
  const link = bio?.on && (await licensed().catch(() => false)) ? bio.links.find((l) => l.id === id && l.on) : undefined;
  if (!link) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  await countBio(link.id, await studioToday()).catch(() => {});
  return new Response(null, { status: 302, headers: { location: link.url, "cache-control": "no-store", "referrer-policy": "strict-origin" } });
}
