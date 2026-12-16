// What a Claude chat can do in the studio through the connector.
// Text and dates go through here; big files go straight to storage with
// studio.py (the chat gets a ready-to-run command from get_upload_command).
import { makeTicket } from "./auth";
import { addMedia, CAPTION_KEYS, createPost, DATE_RE, getPost, KINDS, listPosts, makeRepost, orderMedia, PLATFORMS, Post, removeMedia, saveStats, scheduleReposts, STATUSES, updatePost, validKey } from "./db";
import { evergreenInfo, Info, REPOST_DAYS, STAT_FIELDS, STATS_AFTER_DAYS } from "./evergreen";
import { direct, fileSize, fileUrl, listFiles } from "./store";
import { getSetting } from "./db";
import { createIdea, getIdea, Idea, IDEA_KINDS, IDEA_STATUSES, linkPost, listIdeas, updateIdea } from "./ideas";
import { ideaToPost } from "./ideaPost";
import { cleanBio, getBio, MAX_LINKS, saveBio, type Bio } from "./bio";

export const SERVER_INSTRUCTIONS = `Content Studio is the user's social media planner (posts for their business or personal brand). It holds post cards on a calendar and an Instagram grid preview; the user posts by hand from their phone. Nothing here ever posts to social media.

How to use it:
- Before scheduling, call list_posts for the date range to see what's already planned and which days are open. Use the studio's "today" (it's in list_posts) for relative dates like "next Tuesday".
- A post card holds: title, kind (video, image, carousel, or story = an Instagram Stories storyboard), status (idea -> production -> ready -> posted), date (YYYY-MM-DD, or YYYY-MM-DDTHH:MM for a time), platforms, one caption per platform (instagram, tiktok, facebook, youtube, linkedin, plus "shorts": a YouTube Shorts title under 100 characters), hashtags, on-screen text, notes, and a series/pillar tag.
- When you finish a post in this chat, save it as a card: create_post (or update_post if it already exists), with every caption you wrote and the hashtags kept in the hashtags field (the studio adds them when copying a caption). Use curly quotes and apostrophes in captions, never straight ones.
- To put a finished video or slides into a post, call get_upload_command and run the command it gives in your code tool, once per file, in order. For a story storyboard, put each frame's text and direction in notes as "Frame 1: ...".
- To work on raw footage the user uploaded, call get_media_links and download with the command it gives.
- Mark a post "ready" when its media and captions are in. Only the user marks posts "posted", unless they tell you they posted it.
- Don't change or move posts the user didn't ask about. Share the open_in_studio link when you create or finish a post.

Results and evergreen reposts:
- About a week after a post goes out, the studio asks for its numbers (views, likes, comments, saves, shares). When the user sends a screenshot of a post's Insights, read the numbers off it, call list_stats_to_add (or list_posts) to find which post it is (match the date, the cover or the caption), confirm with the user if it's unclear, then call add_post_stats. Only enter numbers you can actually read; leave the rest out.
- Numbers keep growing after the first entry, so they can be updated any time: when the user sends newer numbers for a post that already has some, find it (list_stats_to_add with include_with_numbers, or list_posts) and call add_post_stats again. The new numbers replace the old ones and the evergreen ranking updates by itself; tell the user what changed (the result has previous_numbers).
- The best posts (top quarter by score, once 3 or more have numbers; saves and shares count most) become "evergreen" and come back about 3 months after they went out. As soon as a post turns evergreen, the studio puts its repost card on the calendar by itself, on that comeback day (same files and captions, status ready). add_post_stats reports any cards it scheduled in repost_scheduled: tell the user the date, and offer to freshen the hook or first line with update_post. Don't call repost_post for those; to change the day, move the card with update_post. list_evergreen shows evergreen posts and their repost cards. repost_post is for reposting any other posted post now.

Brain dump (separate from the planner, no calendar slot):
- A looser space for long-form YouTube videos (kind youtube), blog posts (blog), LinkedIn posts and articles (linkedin) and any loose idea (note). Each item has a title, status (new -> drafting -> done), a free-form body (outline, script, transcript, full draft), links, an optional target date, and files.
- Long-form YouTube videos, blog posts and LinkedIn pieces belong here, not as post cards. Save outlines, scripts and drafts you write with add_to_brain_dump, or update_brain_dump_item on an existing one (use append_body to add to it without rewriting what's there). Use curly quotes and apostrophes.
- Check list_brain_dump before adding, so you update an existing item instead of making a duplicate.
- To turn an item into social posts (e.g. teaser Reels from a YouTube video), call make_post_from_brain_dump once per post, then fill in captions with update_post.
- Files for an item (raw footage, screenshots) go up with get_upload_command and brain_dump_id; get_media_links with brain_dump_id gives download links.

Link in bio:
- The studio has one public link-in-bio page (<site>/links) with the user's name, a short line and their links. get_link_page shows it; update_link_page changes it. Send the whole links list in the order it should show (the first link stands out). Keep each link's id when you keep a link. Only switch the page on or off when the user asks.`;

/** The owner's time zone: saved from their browser at sign-in, else TIMEZONE, else US Central. */
export async function studioZone(): Promise<string> {
  const saved = await getSetting("timezone").catch(() => null);
  for (const z of [saved, process.env.TIMEZONE, "America/Chicago"]) {
    if (!z) continue;
    try { new Intl.DateTimeFormat("en-CA", { timeZone: z }); return z; } catch {}
  }
  return "UTC";
}
let zone = "America/Chicago";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
/** Call once per request before tools run. */
export async function prepareTools() { zone = await studioZone(); evergreen = new Map(); }
const weekday = (d: string) => new Date(d.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

type Ctx = { origin: string };
type Tool = {
  name: string; title: string; description: string; inputSchema: any;
  annotations?: Record<string, boolean>;
  run: (a: any, ctx: Ctx) => Promise<unknown>;
};

class UserError extends Error {}
export const isUserError = (e: unknown) => e instanceof UserError;

const postFields = {
  title: { type: "string", description: "Short working title, e.g. 'Behind the scenes tour'" },
  kind: { type: "string", enum: [...KINDS], description: "story = Instagram Stories storyboard (not shown on the feed grid)" },
  status: { type: "string", enum: [...STATUSES] },
  scheduled_at: { type: ["string", "null"], description: "Posting date YYYY-MM-DD, or YYYY-MM-DDTHH:MM with a time (studio's local time). null = no date yet" },
  platforms: { type: "array", items: { type: "string", enum: [...PLATFORMS] } },
  captions: {
    type: "object",
    description: "Captions by platform. On update, only the platforms you include change; send \"\" to clear one.",
    properties: Object.fromEntries(CAPTION_KEYS.map((k) => [k, { type: "string", description: k === "shorts" ? "YouTube Shorts title, under 100 characters" : `${k} caption` }])),
    additionalProperties: false,
  },
  hashtags: { type: "string", description: "Space-separated hashtags, e.g. '#smallbusiness #behindthescenes'" },
  onscreen_text: { type: "string", description: "Text that appears on the video or slides" },
  notes: { type: "string", description: "Anything else: hook ideas, b-roll list, storyboard frames, posting tips" },
  series: { type: "string", description: "Content series or pillar, e.g. 'Market update'" },
};

function checkFields(a: any) {
  if ("scheduled_at" in a && a.scheduled_at !== null && !(typeof a.scheduled_at === "string" && DATE_RE.test(a.scheduled_at)))
    throw new UserError("scheduled_at must be YYYY-MM-DD or YYYY-MM-DDTHH:MM (or null)");
  if ("status" in a && !(STATUSES as readonly string[]).includes(a.status)) throw new UserError(`status must be one of ${STATUSES.join(", ")}`);
  if ("kind" in a && !(KINDS as readonly string[]).includes(a.kind)) throw new UserError(`kind must be one of ${KINDS.join(", ")}`);
  if (a.captions?.shorts && a.captions.shorts.length >= 100) throw new UserError("The YouTube Shorts title must be under 100 characters");
}

const human = (n: number) => (n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : n < 1024 ** 3 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
const link = (ctx: Ctx, id: string) => `${ctx.origin}/#post=${id}`;

let evergreen = new Map<string, Info>();
async function loadEvergreen(posts?: Post[]) { evergreen = evergreenInfo(posts || (await listPosts()), today()); return evergreen; }
/** All posts, after putting any new evergreen repost cards on the calendar. */
async function postsScheduled(): Promise<{ posts: Post[]; made: Post[] }> {
  let posts = await listPosts();
  const made = await scheduleReposts(posts);
  if (made.length) posts = await listPosts();
  await loadEvergreen(posts);
  return { posts, made };
}

function results(p: Post) {
  const i = evergreen.get(p.id);
  if (!i) return undefined;
  const s = p.stats;
  return {
    posted_on: i.posted_on,
    numbers: s?.stats_at ? Object.fromEntries(STAT_FIELDS.map((f) => [f.id, s[f.id]])) : null,
    needs_numbers: i.needs_stats || undefined,
    score: i.score ?? undefined, rank: i.rank ?? undefined,
    evergreen: i.top, repost_on: i.repost_on ?? undefined, repost_due: i.due || undefined,
    repost_state: s?.repost_state || undefined,
    repost_card: i.repost_card ? { id: i.repost_card.id, date: i.repost_card.on, status: i.repost_card.status } : undefined,
  };
}

function summary(p: Post, ctx: Ctx) {
  return {
    id: p.id, title: p.title, date: p.scheduled_at, day: p.scheduled_at ? weekday(p.scheduled_at) : null,
    kind: p.kind, status: p.status, platforms: p.platforms, series: p.series || undefined,
    files: p.media.length, captions_written: Object.keys(p.captions).filter((k) => p.captions[k]?.trim()),
    results: results(p),
    open_in_studio: link(ctx, p.id),
  };
}

function full(p: Post, ctx: Ctx) {
  return {
    ...summary(p, ctx),
    captions: p.captions, hashtags: p.hashtags, onscreen_text: p.onscreen_text, notes: p.notes,
    media: p.media.map((m, i) => ({ media_id: m.id, order: i + 1, name: m.name, size: human(m.size), type: m.type, key: m.key })),
    updated_at: p.updated_at,
  };
}

async function mustGet(id: unknown): Promise<Post> {
  const p = typeof id === "string" ? await getPost(id) : null;
  if (!p) throw new UserError("No post with that id. Use list_posts to find it.");
  return p;
}

/** Hosts a chat must be allowed to reach. */
const domains = (ctx: Ctx) => (direct() ? `${new URL(ctx.origin).host} and *.r2.cloudflarestorage.com` : new URL(ctx.origin).host);

async function uploadCommand(ctx: Ctx, postId?: string, ideaId?: string) {
  const ticket = await makeTicket(24);
  const target = postId ? ` --post ${postId}` : ideaId ? ` --idea ${ideaId}` : "";
  return {
    how: `Run in your code tool (bash). Needs ${domains(ctx)} in Claude's allowed network domains. Upload files one at a time, in the order they should appear. Re-running resumes a broken upload.`,
    setup: `curl -fsSL ${ctx.origin}/studio.py -o studio.py`,
    upload: `python3 studio.py --site ${ctx.origin} --ticket ${ticket} upload "PATH/TO/FILE"${target}`,
    pass_expires: "in 24 hours",
    if_blocked: `If curl says the host isn't allowed, tell the user to add ${domains(ctx)} under Claude Settings > Capabilities > allowed domains, then try again.`,
  };
}

// ---------- Brain dump ----------

const ideaLink = (ctx: Ctx, id: string) => `${ctx.origin}/#idea=${id}`;

async function mustIdea(id: unknown): Promise<Idea> {
  const i = typeof id === "string" ? await getIdea(id) : null;
  if (!i) throw new UserError("No brain dump item with that id. Use list_brain_dump to find it.");
  return i;
}

function ideaSummary(i: Idea, ctx: Ctx) {
  return {
    id: i.id, title: i.title, kind: i.kind, status: i.status, target_date: i.target_date,
    preview: i.body.replace(/\s+/g, " ").slice(0, 160), words: i.body.trim() ? i.body.trim().split(/\s+/).length : 0,
    files: i.files.length, posts_made: i.post_ids.length, updated_at: i.updated_at.slice(0, 16),
    open_in_studio: ideaLink(ctx, i.id),
  };
}

async function ideaFull(i: Idea, ctx: Ctx) {
  const posts = (await Promise.all(i.post_ids.map((id) => getPost(id)))).filter(Boolean) as Post[];
  return {
    ...ideaSummary(i, ctx), preview: undefined, body: i.body, links: i.links,
    files: i.files.map((f, n) => ({ order: n + 1, name: f.name, size: human(f.size), type: f.type, key: f.key })),
    posts_made: posts.map((p) => summary(p, ctx)),
  };
}

const ideaFields = {
  title: { type: "string", description: "Short working title, e.g. '5 mistakes beginners make'" },
  kind: { type: "string", enum: [...IDEA_KINDS], description: "youtube = long-form YouTube video, blog = blog post (website or other blog), linkedin = LinkedIn post or article, note = anything else" },
  status: { type: "string", enum: [...IDEA_STATUSES] },
  body: { type: "string", description: "Free-form text: the idea, outline, script, transcript or full draft. Replaces the whole body." },
  links: { type: "string", description: "Links, one per line (research, sources, references)" },
  target_date: { type: ["string", "null"], description: "Optional target date YYYY-MM-DD (e.g. the Saturday a YouTube video goes up). null = none" },
};

function checkIdea(a: any) {
  if ("kind" in a && !(IDEA_KINDS as readonly string[]).includes(a.kind)) throw new UserError(`kind must be one of ${IDEA_KINDS.join(", ")}`);
  if ("status" in a && !(IDEA_STATUSES as readonly string[]).includes(a.status)) throw new UserError(`status must be one of ${IDEA_STATUSES.join(", ")}`);
  if ("target_date" in a && a.target_date !== null && !(typeof a.target_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a.target_date)))
    throw new UserError("target_date must be YYYY-MM-DD (or null)");
}

const bioOut = (b: Bio, ctx: Ctx) => ({
  page: `${ctx.origin}/links`, live: b.on, name: b.name, bio: b.bio, look: b.look, has_photo: !!b.photo,
  links: b.links,
});

const BIO_TOOLS: Tool[] = [
  {
    name: "get_link_page",
    title: "Get the link-in-bio page",
    description: "The user's public link-in-bio page: its address, whether it's live, name, short bio line and links (in order).",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run(_a, ctx) { return bioOut(await getBio(), ctx); },
  },
  {
    name: "update_link_page",
    title: "Update the link-in-bio page",
    description: `Change the link-in-bio page. Only the fields you send change. links replaces the whole list (up to ${MAX_LINKS}), in display order; keep each existing link's id. url can be a web address, an email or a phone number. Photo changes happen in the studio.`,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name or business name at the top" },
        bio: { type: "string", description: "One or two short lines under the name" },
        links: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Existing link id (leave out for a new link)" },
              label: { type: "string", description: "Button text, e.g. 'Book a call'" },
              url: { type: "string" },
              on: { type: "boolean", description: "false hides it without deleting" },
            },
            required: ["label", "url"], additionalProperties: false,
          },
        },
        live: { type: "boolean", description: "Switch the page on or off. Only when the user asks." },
      },
      additionalProperties: false,
    },
    async run(a, ctx) {
      const { live, ...rest } = a || {};
      let next: Bio;
      try { next = cleanBio(live === undefined ? rest : { ...rest, on: live }, await getBio()); }
      catch (e: any) { throw new UserError(e.message); }
      await saveBio(next);
      return { updated: true, ...bioOut(next, ctx) };
    },
  },
];

const IDEA_TOOLS: Tool[] = [
  {
    name: "list_brain_dump",
    title: "List brain dump items",
    description: "List the brain dump: long-form YouTube video ideas, blog posts, LinkedIn pieces and loose ideas, newest first. Done items are left out unless status is 'done' or include_done is true.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...IDEA_KINDS] },
        status: { type: "string", enum: [...IDEA_STATUSES] },
        search: { type: "string", description: "Words to find in titles, text or links" },
        include_done: { type: "boolean" },
      },
      additionalProperties: false,
    },
    async run(a, ctx) {
      const q = typeof a.search === "string" ? a.search.toLowerCase().trim() : "";
      const items = (await listIdeas()).filter((i) => {
        if (a.kind && i.kind !== a.kind) return false;
        if (a.status) { if (i.status !== a.status) return false; }
        else if (!a.include_done && i.status === "done") return false;
        if (q && ![i.title, i.body, i.links].join(" ").toLowerCase().includes(q)) return false;
        return true;
      });
      return { today: today(), count: items.length, items: items.slice(0, 200).map((i) => ideaSummary(i, ctx)) };
    },
  },
  {
    name: "get_brain_dump_item",
    title: "Get a brain dump item",
    description: "Everything on one brain dump item: full text, links, files, and the post cards made from it.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
    async run(a, ctx) { return ideaFull(await mustIdea(a.id), ctx); },
  },
  {
    name: "add_to_brain_dump",
    title: "Add to the brain dump",
    description: "Save a new brain dump item: a long-form YouTube video idea or script, a blog draft, a LinkedIn post or article, or a loose idea. Give a title or a body (the first line becomes the title).",
    inputSchema: { type: "object", properties: ideaFields, additionalProperties: false },
    async run(a, ctx) {
      checkIdea(a);
      if (!a.title?.trim() && !a.body?.trim()) throw new UserError("Give a title or some text");
      return { created: true, ...(await ideaFull(await createIdea(a), ctx)) };
    },
  },
  {
    name: "update_brain_dump_item",
    title: "Update a brain dump item",
    description: "Change fields on a brain dump item. Only the fields you send change. append_body adds text to the end of the body (after a blank line) without rewriting it.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, ...ideaFields, append_body: { type: "string", description: "Text to add to the end of the body" } },
      required: ["id"], additionalProperties: false,
    },
    async run(a, ctx) {
      await mustIdea(a.id);
      checkIdea(a);
      const { id, ...fields } = a;
      return { updated: true, ...(await ideaFull((await updateIdea(id, fields))!, ctx)) };
    },
  },
  {
    name: "make_post_from_brain_dump",
    title: "Make a post card from a brain dump item",
    description: "Start a post card on the planner from a brain dump item (e.g. one teaser Reel from a YouTube video). The post gets the item's text in its notes and is linked back to it. Call once per post, then add captions with update_post.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Brain dump item id" },
        title: { type: "string", description: "Post title (default: the item's title)" },
        kind: { type: "string", enum: [...KINDS] },
        scheduled_at: postFields.scheduled_at,
        attach_files: { type: "boolean", description: "Also put the item's files on the post (default false)" },
      },
      required: ["id"], additionalProperties: false,
    },
    async run(a, ctx) {
      const idea = await mustIdea(a.id);
      checkFields(a);
      const p = await createPost(ideaToPost(idea, a));
      if (a.attach_files && idea.files.length) await addMedia(p.id, idea.files);
      await linkPost(idea.id, p.id);
      return { created: true, from_brain_dump: idea.title, ...full((await getPost(p.id))!, ctx) };
    },
  },
];


const STATS_TOOLS: Tool[] = [
  {
    name: "list_stats_to_add",
    title: "List posts waiting for their numbers",
    description: `Posted posts that have been out ${STATS_AFTER_DAYS}+ days and have no numbers yet (newest first), with their caption start and cover so you can match an Insights screenshot to the right post. include_recent also lists posts from the last ${STATS_AFTER_DAYS} days. include_with_numbers also lists posted posts that already have numbers (to update ones that kept growing).`,
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: { include_recent: { type: "boolean" }, include_with_numbers: { type: "boolean" } }, additionalProperties: false },
    async run(a, ctx) {
      const { posts } = await postsScheduled();
      const info = evergreen;
      const list = posts
        .filter((p) => { const i = info.get(p.id); if (!i) return false;
          if (p.stats?.stats_at) return !!a.include_with_numbers;
          return !p.stats?.stats_skipped && (i.needs_stats || a.include_recent || a.include_with_numbers); })
        .sort((x, y) => (info.get(y.id)!.posted_on < info.get(x.id)!.posted_on ? -1 : 1));
      return {
        today: today(),
        how: "Read the numbers off the user's Insights screenshot, then call add_post_stats with the post id (also for posts that already have numbers: it updates them). Ask the user if you can't tell which post it is.",
        count: list.length,
        posts: list.slice(0, 50).map((p) => ({
          ...summary(p, ctx),
          caption_start: (p.captions.instagram || Object.values(p.captions).find((c) => c?.trim()) || "").replace(/\s+/g, " ").slice(0, 120),
        })),
      };
    },
  },
  {
    name: "add_post_stats",
    title: "Add or update a post's numbers",
    description: "Save how a posted post did: views, likes, comments, saves, shares (whole numbers, e.g. from an Instagram Insights screenshot). Works the first time and again later when the numbers have grown: the numbers you send replace the saved ones, missing ones stay as they are, and the evergreen ranking updates. previous_numbers in the result shows what was saved before. Also sets whether it's evergreen (auto = let the numbers decide, yes, no) and can fix posted_on (YYYY-MM-DD).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Post id" },
        ...Object.fromEntries(STAT_FIELDS.map((f) => [f.id, { type: "integer", minimum: 0 }])),
        evergreen: { type: "string", enum: ["auto", "yes", "no"] },
        posted_on: { type: "string", description: "The day it went out, YYYY-MM-DD (only if the studio has it wrong)" },
      },
      required: ["id"], additionalProperties: false,
    },
    async run(a, ctx) {
      const p = await mustGet(a.id);
      if (p.kind === "story") throw new UserError("Stories aren't tracked for reposts (they're gone after a day), so there's nothing to save.");
      if (p.status !== "posted") throw new UserError("That post isn't marked posted yet. Ask the user whether it's been posted (then set status 'posted' with update_post).");
      if (a.posted_on && !/^\d{4}-\d{2}-\d{2}$/.test(a.posted_on)) throw new UserError("posted_on must be YYYY-MM-DD");
      const { id, ...rest } = a;
      const before = p.stats?.stats_at ? Object.fromEntries(STAT_FIELDS.map((f) => [f.id, p.stats![f.id]])) : undefined;
      await saveStats(id, rest);
      const { posts, made } = await postsScheduled();
      const saved = posts.find((x) => x.id === id)!;
      return {
        saved: true, updated: !!before || undefined, previous_numbers: before, ...summary(saved, ctx),
        repost_scheduled: made.length ? made.map((m) => summary(m, ctx)) : undefined,
        tell_user: made.length ? "These evergreen posts now have a repost card on the calendar on the date shown. Tell the user, and offer to freshen each one's hook or first line." : undefined,
      };
    },
  },
  {
    name: "list_evergreen",
    title: "List evergreen (repost) posts",
    description: `The best posts (top quarter by score once 3+ have numbers, or ones the user marked evergreen) and their repost cards, which the studio puts on the calendar automatically about ${REPOST_DAYS} days after the post went out (repost_card has its id and date). Also shows the full ranking of posts with numbers.`,
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run(_a, ctx) {
      const { posts } = await postsScheduled();
      const info = evergreen;
      const waiting = (p: Post) => { const c = info.get(p.id)!.repost_card; return !!c && c.status !== "posted"; };
      const top = posts.filter((p) => info.get(p.id)?.top).sort((x, y) => (info.get(x.id)!.repost_on! < info.get(y.id)!.repost_on! ? -1 : 1));
      const ranked = posts.filter((p) => info.get(p.id)?.rank).sort((x, y) => info.get(x.id)!.rank! - info.get(y.id)!.rank!);
      return {
        today: today(),
        scoring: "score = views/100 + likes + 2×comments + 4×saves + 4×shares",
        due_now: top.filter((p) => info.get(p.id)!.due).map((p) => summary(p, ctx)),
        coming_up: top.filter((p) => !info.get(p.id)!.due && !p.stats?.repost_state).map((p) => summary(p, ctx)),
        scheduled: top.filter((p) => waiting(p)).map((p) => summary(p, ctx)),
        done_or_skipped: top.filter((p) => p.stats?.repost_state && !waiting(p)).map((p) => ({ id: p.id, title: p.title, repost_state: p.stats!.repost_state })),
        ranking: ranked.slice(0, 30).map((p) => ({ rank: info.get(p.id)!.rank, id: p.id, title: p.title, score: info.get(p.id)!.score, posted_on: info.get(p.id)!.posted_on })),
      };
    },
  },
  {
    name: "repost_post",
    title: "Repost an evergreen post",
    description: "Make a fresh post card from a posted post (same files, captions, hashtags), status ready, with an optional new date, and mark the original as reposted. Afterwards, offer to freshen the hook or first line with update_post.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "The original post's id" }, scheduled_at: postFields.scheduled_at },
      required: ["id"], additionalProperties: false,
    },
    async run(a, ctx) {
      const p = await mustGet(a.id);
      if (p.status !== "posted") throw new UserError("Only posted posts can be reposted.");
      checkFields(a);
      // An evergreen post already has its repost card on the calendar: move that one instead of making a second.
      const card = p.stats?.repost_id ? await getPost(p.stats.repost_id) : null;
      if (card && card.status !== "posted") {
        const moved = a.scheduled_at ? (await updatePost(card.id, { scheduled_at: a.scheduled_at }))! : card;
        await loadEvergreen();
        return { created: false, already_scheduled: true, repost: full(moved, ctx), original: summary((await getPost(p.id))!, ctx) };
      }
      const r = (await makeRepost(p.id, a.scheduled_at))!;
      await loadEvergreen();
      return { created: true, repost: full(r.repost, ctx), original: summary(r.original, ctx) };
    },
  },
];

export const TOOLS: Tool[] = [
  {
    name: "list_posts",
    title: "List posts",
    description: "List post cards, optionally for a date range and/or status. Returns today's date in the studio's time zone, the posts (id, title, date, kind, status, platforms, how many files, which captions are written) and, for a date range, which days are still open.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "First day, YYYY-MM-DD (inclusive)" },
        to: { type: "string", description: "Last day, YYYY-MM-DD (inclusive)" },
        status: { type: "string", enum: [...STATUSES] },
        search: { type: "string", description: "Words to find in titles, captions, notes or series" },
        include_undated: { type: "boolean", description: "Also list posts with no date (default true when no range is given)" },
      },
      additionalProperties: false,
    },
    async run(a, ctx) {
      for (const k of ["from", "to"]) if (a[k] && !/^\d{4}-\d{2}-\d{2}$/.test(a[k])) throw new UserError(`${k} must be YYYY-MM-DD`);
      const ranged = !!(a.from || a.to);
      const undated = a.include_undated ?? !ranged;
      const q = typeof a.search === "string" ? a.search.toLowerCase().trim() : "";
      const { posts: all } = await postsScheduled();
      const posts = all.filter((p) => {
        if (a.status && p.status !== a.status) return false;
        const d = p.scheduled_at?.slice(0, 10);
        if (!d) { if (!undated) return false; }
        else if ((a.from && d < a.from) || (a.to && d > a.to)) return false;
        if (q) {
          const hay = [p.title, p.series, p.notes, p.hashtags, p.onscreen_text, ...Object.values(p.captions)].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const out: any = { today: today(), today_is: weekday(today()), count: posts.length, posts: posts.slice(0, 200).map((p) => summary(p, ctx)) };
      if (a.from && a.to) {
        const used = new Set(posts.map((p) => p.scheduled_at?.slice(0, 10)).filter(Boolean));
        const open: string[] = [];
        for (let d = new Date(a.from + "T12:00:00Z"), n = 0; d <= new Date(a.to + "T12:00:00Z") && n < 120; d.setUTCDate(d.getUTCDate() + 1), n++) {
          const s = d.toISOString().slice(0, 10);
          if (!used.has(s)) open.push(`${s} ${weekday(s)}`);
        }
        out.open_days = open;
      }
      return out;
    },
  },
  {
    name: "get_post",
    title: "Get a post",
    description: "Everything on one post card: captions, hashtags, on-screen text, notes and its files in order.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
    async run(a, ctx) { await loadEvergreen(); return full(await mustGet(a.id), ctx); },
  },
  {
    name: "create_post",
    title: "Create a post",
    description: "Add a new post card to the studio. Only title is required. Returns the new post with its id and a link to open it in the studio.",
    inputSchema: { type: "object", properties: postFields, required: ["title"], additionalProperties: false },
    async run(a, ctx) {
      checkFields(a);
      const p = await createPost({ status: "idea", ...a });
      return { created: true, ...full(p, ctx) };
    },
  },
  {
    name: "update_post",
    title: "Update a post",
    description: "Change some fields on an existing post. Only the fields you send change; captions merge by platform.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, ...postFields }, required: ["id"], additionalProperties: false },
    async run(a, ctx) {
      const p = await mustGet(a.id);
      checkFields(a);
      const { id, ...fields } = a;
      if (fields.captions) {
        const merged = { ...p.captions, ...fields.captions };
        for (const k of Object.keys(merged)) if (!merged[k]) delete merged[k];
        fields.captions = merged;
      }
      return { updated: true, ...full((await updatePost(id, fields))!, ctx) };
    },
  },
  {
    name: "get_upload_command",
    title: "Get an upload command",
    description: "Get a ready-to-run command that uploads a file from this chat's workspace (finished video, carousel slide, photo, raw footage) straight into the studio's storage, and attaches it to a post (post_id) or a brain dump item (brain_dump_id). Works for big files (hundreds of MB or more).",
    inputSchema: {
      type: "object",
      properties: {
        post_id: { type: "string", description: "Attach uploads to this post" },
        brain_dump_id: { type: "string", description: "Or attach uploads to this brain dump item" },
      },
      additionalProperties: false,
    },
    async run(a, ctx) {
      if (a.post_id) await mustGet(a.post_id);
      else if (a.brain_dump_id) await mustIdea(a.brain_dump_id);
      return uploadCommand(ctx, a.post_id, a.post_id ? undefined : a.brain_dump_id);
    },
  },
  {
    name: "get_media_links",
    title: "Get download links for a post's files",
    description: "Temporary download links (12 hours) for the files on a post (post_id) or a brain dump item (brain_dump_id), so this chat can pull raw footage, slides or screenshots into its workspace.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: { post_id: { type: "string" }, brain_dump_id: { type: "string" } }, additionalProperties: false },
    async run(a, ctx) {
      const how = `Download with: curl -fsSL ${ctx.origin}/studio.py -o studio.py && python3 studio.py fetch "URL" -o "NAME" (resumes if cut off). Needs ${domains(ctx)} in Claude's allowed network domains.`;
      if (!a.post_id && a.brain_dump_id) {
        const i = await mustIdea(a.brain_dump_id);
        return { how, files: await Promise.all(i.files.map(async (f, n) => ({ order: n + 1, key: f.key, name: f.name, size: human(f.size), url: await fileUrl(f.key, { origin: ctx.origin }) }))) };
      }
      if (!a.post_id) throw new UserError("Give post_id or brain_dump_id");
      const p = await mustGet(a.post_id);
      return {
        how,
        files: await Promise.all(p.media.map(async (m, i) => ({ order: i + 1, media_id: m.id, name: m.name, size: human(m.size), url: await fileUrl(m.key, { origin: ctx.origin }) }))),
      };
    },
  },
  {
    name: "list_files",
    title: "List uploaded files",
    description: "The most recent files in the studio's storage (uploaded from the phone or from Claude chats), including ones not yet on any post.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "Default 30" } }, additionalProperties: false },
    async run(a) {
      const files: { key: string; name: string; size: string; modified: string }[] = [];
      const raw = await listFiles("uploads/", 5000);
      raw.sort((x, y) => y.modified.localeCompare(x.modified));
      for (const f of raw.slice(0, Math.min(200, Math.max(1, Number(a.limit) || 30))))
        files.push({ key: f.key, name: f.key.split("/").pop()!.replace(/^[0-9a-f]{8}-/, ""), size: human(f.size), modified: f.modified.slice(0, 16) });
      return { files };
    },
  },
  {
    name: "attach_files",
    title: "Attach stored files to a post",
    description: "Add files already in storage (keys from list_files) to a post, in the order given, after any files it already has.",
    inputSchema: {
      type: "object",
      properties: { post_id: { type: "string" }, keys: { type: "array", items: { type: "string" }, minItems: 1 } },
      required: ["post_id", "keys"], additionalProperties: false,
    },
    async run(a, ctx) {
      await mustGet(a.post_id);
      const keys: string[] = (a.keys || []).filter((k: unknown) => typeof k === "string" && validKey(k) && k.startsWith("uploads/"));
      if (!keys.length) throw new UserError("No valid storage keys (they start with uploads/)");
      const type = (k: string) => (/\.(mp4|m4v)$/i.test(k) ? "video/mp4" : /\.mov$/i.test(k) ? "video/quicktime" : /\.png$/i.test(k) ? "image/png" : /\.(jpe?g)$/i.test(k) ? "image/jpeg" : /\.webp$/i.test(k) ? "image/webp" : /\.heic$/i.test(k) ? "image/heic" : "");
      const items = await Promise.all(keys.map(async (k) => {
        const size = await fileSize(k);
        if (size === null) throw new UserError(`${k} isn't in storage. Use list_files to see what's there.`);
        return { key: k, name: k.split("/").pop()!.replace(/^[0-9a-f]{8}-/, ""), size, type: type(k) };
      }));
      await addMedia(a.post_id, items);
      return full((await getPost(a.post_id))!, ctx);
    },
  },
  {
    name: "arrange_files",
    title: "Reorder or remove a post's files",
    description: "Set the order of a post's files (e.g. carousel slides) and/or take files off the post. Taking a file off a post doesn't delete it from storage.",
    inputSchema: {
      type: "object",
      properties: {
        post_id: { type: "string" },
        order: { type: "array", items: { type: "string" }, description: "media_ids in the new order" },
        remove: { type: "array", items: { type: "string" }, description: "media_ids to take off the post" },
      },
      required: ["post_id"], additionalProperties: false,
    },
    async run(a, ctx) {
      const p = await mustGet(a.post_id);
      const ids = new Set(p.media.map((m) => m.id));
      for (const r of a.remove || []) if (ids.has(r)) await removeMedia(p.id, r);
      if (Array.isArray(a.order)) {
        const order = a.order.filter((x: string) => ids.has(x) && !(a.remove || []).includes(x));
        const rest = p.media.map((m) => m.id).filter((x) => !order.includes(x) && !(a.remove || []).includes(x));
        await orderMedia(p.id, [...order, ...rest]);
      }
      return full((await getPost(p.id))!, ctx);
    },
  },
  ...STATS_TOOLS,
  ...IDEA_TOOLS,
  ...BIO_TOOLS,
];
