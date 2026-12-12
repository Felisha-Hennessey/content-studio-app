import { deny, whoIs } from "@/lib/auth";
import { choosePartSize, guard } from "@/lib/r2";
import { BUILT_IN_PART_MAX, direct, startUpload } from "@/lib/store";

function safeName(name: string): string {
  const cleaned = name.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "-").slice(-120);
  return cleaned || "video.mp4";
}

async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { filename, size, contentType, partSize, folder } = await req.json();
  if (typeof size !== "number" || size <= 0) return Response.json({ error: "Missing file size" }, { status: 400 });
  const day = new Date().toISOString().slice(0, 10);
  const rand = crypto.randomUUID().slice(0, 8);
  const top = folder === "thumbs" ? "thumbs" : "uploads";
  const key = `${top}/${day}/${rand}-${safeName(String(filename || ""))}`;
  const uploadId = await startUpload(key, typeof contentType === "string" && contentType ? contentType : "application/octet-stream");
  const ps = direct() ? choosePartSize(size, partSize) : choosePartSize(size, partSize, BUILT_IN_PART_MAX);
  return Response.json({ key, uploadId, partSize: ps, partCount: Math.ceil(size / ps) });
}

export const POST = guard(handlePOST);
