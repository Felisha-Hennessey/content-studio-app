import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { addMedia, getPost, orderMedia, removeMedia, setMediaThumb } from "@/lib/db";
import { withLinks } from "@/lib/postsApi";

type Ctx = { params: Promise<{ id: string }> };

// One endpoint for a post's files: { add: [...] } | { remove: id } | { order: [ids] } | { thumb: { id, key } }
export async function POST(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    const id = (await ctx.params).id;
    if (!(await getPost(id))) return Response.json({ error: "Post not found" }, { status: 404 });
    const b = await req.json().catch(() => ({}));
    if (Array.isArray(b.add)) await addMedia(id, b.add);
    if (typeof b.remove === "string") await removeMedia(id, b.remove);
    if (Array.isArray(b.order)) await orderMedia(id, b.order.filter((x: unknown) => typeof x === "string"));
    if (b.thumb && typeof b.thumb.id === "string" && typeof b.thumb.key === "string") await setMediaThumb(id, b.thumb.id, b.thumb.key);
    return Response.json({ post: await withLinks((await getPost(id))!) });
  })(req);
}
