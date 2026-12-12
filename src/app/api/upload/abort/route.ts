import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { abortUpload } from "@/lib/store";

async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { key, uploadId } = await req.json();
  await abortUpload(String(key), String(uploadId));
  return Response.json({ ok: true });
}

export const POST = guard(handlePOST);
