import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { partUrls } from "@/lib/store";

// Upload links (valid 6 hours) for the given parts.
async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { key, uploadId, partNumbers } = await req.json();
  if (!Array.isArray(partNumbers) || partNumbers.length > 100) {
    return Response.json({ error: "Ask for 1 to 100 parts at a time" }, { status: 400 });
  }
  const urls = await partUrls(String(key), String(uploadId), partNumbers.map(Number), new URL(req.url).origin);
  return Response.json({ urls });
}

export const POST = guard(handlePOST);
