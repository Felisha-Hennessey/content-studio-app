import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { createPost, listPosts, scheduleReposts } from "@/lib/db";
import { withLinks } from "@/lib/postsApi";

async function handleGET(req: Request) {
  if (!(await whoIs(req))) return deny();
  let posts = await listPosts();
  // Evergreen posts that don't have their repost card yet get it now, on their comeback day.
  if ((await scheduleReposts(posts).catch(() => [])).length) posts = await listPosts();
  return Response.json({ posts: await Promise.all(posts.map(withLinks)) });
}

async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const body = await req.json().catch(() => ({}));
  return Response.json({ post: await withLinks(await createPost(body)) });
}

export const GET = guard(handleGET);
export const POST = guard(handlePOST);
