import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { countBio, getBio } from "@/lib/bio";
import { studioToday } from "@/lib/db";
import { licensed } from "@/lib/license";

// The public link-in-bio page. It reads only the link-in-bio settings: nothing
// else in the studio is reachable from here, and nobody needs to sign in.

async function load() {
  await connection();
  const bio = await getBio().catch(() => null);
  if (!bio?.on || !(await licensed().catch(() => false))) return null;
  return bio;
}

export async function generateMetadata(): Promise<Metadata> {
  const bio = await load();
  if (!bio) return { title: "Not found", robots: { index: false } };
  return { title: bio.name || "Links", description: bio.bio.slice(0, 160) || undefined, manifest: null };
}

export default async function Links() {
  const bio = await load();
  if (!bio) notFound();
  await countBio("_view", await studioToday()).catch(() => {});
  const initials = bio.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => (w.match(/\p{L}|\d/u) || [""])[0].toUpperCase()).join("");
  return (
    <div className="biopage" data-look={bio.look}>
      <div className="biowrap">
        {bio.photo
          ? <img className="bioavatar" src={bio.photo} alt="" />
          : initials ? <div className="bioavatar bioinitials" aria-hidden="true">{initials}</div> : null}
        {bio.name && <h1 className="bioname">{bio.name}</h1>}
        {bio.bio && <p className="biotext">{bio.bio}</p>}
        <div className="biolinks">
          {bio.links.filter((l) => l.on).map((l) => (
            <a key={l.id} className="biolink" href={`/links/go/${l.id}`} rel="noopener nofollow">{l.label}</a>
          ))}
        </div>
      </div>
    </div>
  );
}
