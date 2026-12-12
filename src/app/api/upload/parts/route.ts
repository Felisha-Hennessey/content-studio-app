import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { listParts } from "@/lib/store";

// Which parts already arrived (used to resume an interrupted upload).
async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { key, uploadId } = await req.json();
  try {
    return Response.json({ parts: await listParts(String(key), String(uploadId)) });
  } catch {
    return Response.json({ error: "Upload not found" }, { status: 404 });
  }
}

export const POST = guard(handlePOST);
