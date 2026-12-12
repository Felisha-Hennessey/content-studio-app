import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { listFiles } from "@/lib/store";

async function handleGET(req: Request) {
  if (!(await whoIs(req))) return deny();
  const files = (await listFiles("uploads/")).map((o) => ({
    key: o.key,
    name: o.key.split("/").pop()!.replace(/^[0-9a-f]{8}-/, ""),
    size: o.size,
    modified: o.modified,
  }));
  files.sort((a, b) => b.modified.localeCompare(a.modified));
  return Response.json({ files });
}

export const GET = guard(handleGET);
