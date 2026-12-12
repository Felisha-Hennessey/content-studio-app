import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";
import { fileUrl } from "@/lib/store";

// A temporary download link (valid about 12 hours).
async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { key, attachment } = await req.json();
  if (typeof key !== "string" || !key.startsWith("uploads/")) {
    return Response.json({ error: "Unknown file" }, { status: 400 });
  }
  const name = key.split("/").pop()!.replace(/^[0-9a-f]{8}-/, "");
  const url = await fileUrl(key, { downloadName: attachment ? name : undefined, origin: new URL(req.url).origin });
  return Response.json({ url, name });
}

export const POST = guard(handlePOST);
