import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { deletePost, getPost, updatePost } from "@/lib/db";
import { withLinks } from "@/lib/postsApi";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => Response.json({ error: "Post not found" }, { status: 404 });

export async function GET(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    const p = await getPost((await ctx.params).id);
    return p ? Response.json({ post: await withLinks(p) }) : notFound();
  })(req);
}

export async function PATCH(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    const p = await updatePost((await ctx.params).id, await req.json().catch(() => ({})));
    return p ? Response.json({ post: await withLinks(p) }) : notFound();
  })(req);
}

export async function DELETE(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    await deletePost((await ctx.params).id);
    return Response.json({ ok: true });
  })(req);
}
