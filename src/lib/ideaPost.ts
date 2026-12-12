import type { Idea } from "./ideas";

/** Post card fields for a post started from a brain dump item. */
export function ideaToPost(idea: Idea, over: { title?: string; kind?: string; scheduled_at?: string | null } = {}) {
  const platforms = idea.kind === "youtube" ? ["youtube"] : idea.kind === "linkedin" ? ["linkedin"] : ["instagram"];
  const notes = [`From brain dump: ${idea.title || "Untitled"}`, idea.body, idea.links && `Links:\n${idea.links}`].filter(Boolean).join("\n\n");
  return {
    title: over.title || idea.title || "Untitled",
    kind: over.kind || (idea.files.length > 1 ? "carousel" : "video"),
    status: "idea",
    platforms,
    notes: notes.slice(0, 20000),
    ...(over.scheduled_at !== undefined ? { scheduled_at: over.scheduled_at } : {}),
  };
}
