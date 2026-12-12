import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { deleteFile } from "@/lib/store";

async function handlePOST(req: Request) {
  if ((await whoIs(req)) !== "owner") return deny();
  const { key } = await req.json();
  if (typeof key !== "string" || !key.startsWith("uploads/")) {
    return Response.json({ error: "Unknown file" }, { status: 400 });
  }
  await deleteFile(key);
  return Response.json({ ok: true });
}

export const POST = guard(handlePOST);
