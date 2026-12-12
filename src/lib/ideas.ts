// Brain dump: a looser space than the planner, for long-form YouTube videos,
// blog posts, LinkedIn posts and any loose idea. Items have no slot on the
// calendar; one can be turned into post cards later.
import { db, DATE_RE, now, str, validKey, workspace } from "./db";
import { signGet } from "./r2";

/** youtube = long-form YouTube video, blog = blog post, linkedin = LinkedIn post or article, note = anything else */
export const IDEA_KINDS = ["youtube", "blog", "linkedin", "note"] as const;
export const IDEA_STATUSES = ["new", "drafting", "done"] as const;

export type IdeaFile = { key: string; name: string; size: number; type: string };
export type Idea = {
  id: string; title: string; kind: string; status: string; body: string; links: string;
  target_date: string | null; files: IdeaFile[]; post_ids: string[];
  created_at: string; updated_at: string;
};

const BODY_MAX = 200000;

function rowToIdea(r: any): Idea {
  let files: IdeaFile[] = [];
  let post_ids: string[] = [];
  try { files = JSON.parse(r.files || "[]"); } catch {}
  try { post_ids = JSON.parse(r.post_ids || "[]"); } catch {}
  return { ...r, files, post_ids };
}

function clean(input: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ("title" in input) out.title = str(input.title, 300);
  if ("kind" in input && (IDEA_KINDS as readonly string[]).includes(input.kind)) out.kind = input.kind;
  if ("status" in input && (IDEA_STATUSES as readonly string[]).includes(input.status)) out.status = input.status;
  if ("body" in input) out.body = str(input.body, BODY_MAX);
  if ("links" in input) out.links = str(input.links, 20000);
  if ("target_date" in input)
    out.target_date = typeof input.target_date === "string" && DATE_RE.test(input.target_date) ? input.target_date.slice(0, 10) : null;
  return out;
}

export async function listIdeas(): Promise<Idea[]> {
  const d = await db();
  const { results } = await d.prepare(`SELECT * FROM ideas WHERE workspace_id = ? ORDER BY updated_at DESC`).bind(workspace()).all();
  return results.map(rowToIdea);
}

export async function getIdea(id: string): Promise<Idea | null> {
  const d = await db();
  const r = await d.prepare(`SELECT * FROM ideas WHERE workspace_id = ? AND id = ?`).bind(workspace(), id).first();
  return r ? rowToIdea(r) : null;
}

export async function createIdea(input: any): Promise<Idea> {
  const d = await db();
  const id = crypto.randomUUID();
  const vals: Record<string, unknown> = { kind: "note", status: "new", ...clean(input) };
  // A quick dump with no title: use its first line.
  if (!vals.title && typeof vals.body === "string") vals.title = vals.body.trim().split("\n")[0].slice(0, 120);
  const cols = Object.keys(vals);
  await d
    .prepare(`INSERT INTO ideas (id, workspace_id, created_at, updated_at, ${cols.join(", ")}) VALUES (?, ?, ?, ?, ${cols.map(() => "?").join(", ")})`)
    .bind(id, workspace(), now(), now(), ...cols.map((c) => vals[c]))
    .run();
  return (await getIdea(id))!;
}

/** Only the fields given change. append_body adds text to the end of the body instead of replacing it. */
export async function updateIdea(id: string, input: any): Promise<Idea | null> {
  const cur = await getIdea(id);
  if (!cur) return null;
  const vals = clean(input);
  if (typeof input.append_body === "string" && input.append_body.trim()) {
    const base = typeof vals.body === "string" ? vals.body : cur.body;
    vals.body = (base.trim() ? base.replace(/\s+$/, "") + "\n\n" : "") + input.append_body.trim();
    vals.body = (vals.body as string).slice(0, BODY_MAX);
  }
  return save(id, vals);
}

async function save(id: string, vals: Record<string, unknown>): Promise<Idea | null> {
  const cols = Object.keys(vals);
  const d = await db();
  if (cols.length) {
    await d
      .prepare(`UPDATE ideas SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE workspace_id = ? AND id = ?`)
      .bind(...cols.map((c) => vals[c]), now(), workspace(), id)
      .run();
  }
  return getIdea(id);
}

export async function deleteIdea(id: string): Promise<void> {
  const d = await db();
  await d.prepare(`DELETE FROM ideas WHERE workspace_id = ? AND id = ?`).bind(workspace(), id).run();
}

/** Add stored files (screenshots, voice notes, footage). Removing one never deletes it from storage. */
export async function addIdeaFiles(id: string, items: any[]): Promise<Idea | null> {
  const cur = await getIdea(id);
  if (!cur) return null;
  const have = new Set(cur.files.map((f) => f.key));
  const add = items
    .filter((m) => typeof m?.key === "string" && validKey(m.key) && m.key.startsWith("uploads/") && !have.has(m.key))
    .map((m) => ({ key: m.key, name: str(m.name, 300) || m.key.split("/").pop(), size: Number(m.size) || 0, type: str(m.type, 100) }));
  return save(id, { files: JSON.stringify([...cur.files, ...add]) });
}

export async function removeIdeaFile(id: string, key: string): Promise<Idea | null> {
  const cur = await getIdea(id);
  if (!cur) return null;
  return save(id, { files: JSON.stringify(cur.files.filter((f) => f.key !== key)) });
}

export async function linkPost(id: string, postId: string): Promise<Idea | null> {
  const cur = await getIdea(id);
  if (!cur) return null;
  if (cur.post_ids.includes(postId)) return cur;
  return save(id, { post_ids: JSON.stringify([...cur.post_ids, postId]) });
}

/** Temporary links for the browser. */
export async function ideaWithLinks(i: Idea) {
  return { ...i, files: await Promise.all(i.files.map(async (f) => ({ ...f, url: await signGet(f.key) }))) };
}

export const IDEA_KIND_LABELS: Record<string, string> = {
  youtube: "YouTube video", blog: "Blog", linkedin: "LinkedIn", note: "Idea",
};
