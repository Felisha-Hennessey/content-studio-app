import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { addIdeaFiles, ideaWithLinks, removeIdeaFile } from "@/lib/ideas";

type Ctx = { params: Promise<{ id: string }> };

// { add: [{ key, name, size, type }] } | { remove: key }
export async function POST(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    const id = (await ctx.params).id;
    const b = await req.json().catch(() => ({}));
    let i = null;
    if (Array.isArray(b.add)) i = await addIdeaFiles(id, b.add);
    if (typeof b.remove === "string") i = await removeIdeaFile(id, b.remove);
    if (!i) return Response.json({ error: "Brain dump item not found" }, { status: 404 });
    return Response.json({ idea: await ideaWithLinks(i) });
  })(req);
}
