import type { Post } from "./db";
import { signGet } from "./r2";

/** Add temporary links for every stored file on a post. */
export async function withLinks(p: Post) {
  const s = (k: string | null) => (k ? signGet(k) : Promise.resolve(null));
  return {
    ...p,
    cover_url: await s(p.cover_key),
    cover_thumb_url: await s(p.cover_thumb_key),
    media: await Promise.all(p.media.map(async (m) => ({ ...m, url: await signGet(m.key), thumb_url: await s(m.thumb_key) }))),
  };
}
