import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { addMedia, createPost, getPost } from "@/lib/db";
import { getIdea, ideaWithLinks, linkPost } from "@/lib/ideas";
import { withLinks } from "@/lib/postsApi";
import { ideaToPost } from "@/lib/ideaPost";

type Ctx = { params: Promise<{ id: string }> };

/** Start a post card from a brain dump item: title + the item's text in notes, files attached. */
export async function POST(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    const idea = await getIdea((await ctx.params).id);
    if (!idea) return Response.json({ error: "Brain dump item not found" }, { status: 404 });
    const b = await req.json().catch(() => ({}));
    const p = await createPost(ideaToPost(idea, b));
    if (b.with_files !== false && idea.files.length) await addMedia(p.id, idea.files);
    const linked = await linkPost(idea.id, p.id);
    return Response.json({ post: await withLinks((await getPost(p.id))!), idea: await ideaWithLinks(linked!) });
  })(req);
}
