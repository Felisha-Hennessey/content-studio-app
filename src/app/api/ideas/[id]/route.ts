import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { deleteIdea, getIdea, ideaWithLinks, updateIdea } from "@/lib/ideas";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => Response.json({ error: "Brain dump item not found" }, { status: 404 });

export async function GET(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    const i = await getIdea((await ctx.params).id);
    return i ? Response.json({ idea: await ideaWithLinks(i) }) : notFound();
  })(req);
}

export async function PATCH(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    const i = await updateIdea((await ctx.params).id, await req.json().catch(() => ({})));
    return i ? Response.json({ idea: await ideaWithLinks(i) }) : notFound();
  })(req);
}

export async function DELETE(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    await deleteIdea((await ctx.params).id);
    return Response.json({ ok: true });
  })(req);
}
