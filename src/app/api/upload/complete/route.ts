import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { completeUpload } from "@/lib/store";

async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { key, uploadId, parts } = await req.json();
  await completeUpload(String(key), String(uploadId), parts);
  return Response.json({ ok: true, key });
}

export const POST = guard(handlePOST);
