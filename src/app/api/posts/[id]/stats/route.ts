import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { getPost, makeRepost, saveStats, scheduleReposts } from "@/lib/db";
import { withLinks } from "@/lib/postsApi";

type Ctx = { params: Promise<{ id: string }> };

// Results and evergreen choices for one post:
// { views, likes, comments, saves, shares } | { skip: true } | { evergreen: "auto"|"yes"|"no" }
// | { repost: "later"|"skip"|"undo" } | { repost: "make" } (makes the repost card)
// Answers { post, scheduled }: scheduled = repost cards just put on the calendar for evergreen posts.
export async function POST(req: Request, ctx: Ctx) {
  return guard(async () => {
    if (!(await whoIs(req))) return deny();
    const id = (await ctx.params).id;
    const b = await req.json().catch(() => ({}));
    if (b.repost === "make") {
      const r = await makeRepost(id, b.scheduled_at);
      if (!r) return Response.json({ error: "Post not found" }, { status: 404 });
      return Response.json({ post: await withLinks(r.original), repost: await withLinks(r.repost) });
    }
    const p = await saveStats(id, {
      views: b.views, likes: b.likes, comments: b.comments, saves: b.saves, shares: b.shares,
      skip: b.skip === true,
      evergreen: ["auto", "yes", "no"].includes(b.evergreen) ? b.evergreen : undefined,
      repost: ["later", "skip", "undo"].includes(b.repost) ? b.repost : undefined,
      posted_on: typeof b.posted_on === "string" ? b.posted_on : undefined,
    });
    if (!p) return Response.json({ error: "Post not found" }, { status: 404 });
    // New numbers or a "Yes" can make posts evergreen: put their repost cards on the calendar now.
    const scheduled = await scheduleReposts();
    const fresh = (await getPost(id)) || p;
    return Response.json({ post: await withLinks(fresh), scheduled: await Promise.all(scheduled.map(withLinks)) });
  })(req);
}
