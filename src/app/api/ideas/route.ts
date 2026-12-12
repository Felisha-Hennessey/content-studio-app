import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { createIdea, ideaWithLinks, listIdeas } from "@/lib/ideas";

async function handleGET(req: Request) {
  if (!(await whoIs(req))) return deny();
  return Response.json({ ideas: await Promise.all((await listIdeas()).map(ideaWithLinks)) });
}

async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  return Response.json({ idea: await ideaWithLinks(await createIdea(await req.json().catch(() => ({})))) });
}

export const GET = guard(handleGET);
export const POST = guard(handlePOST);
