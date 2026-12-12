// File storage (Cloudflare R2), two ways:
//  - "direct": R2 API keys are set (R2_ACCESS_KEY_ID ...). Phones and Claude
//    chats send and fetch files straight to/from *.r2.cloudflarestorage.com
//    with presigned links. Needs the bucket's CORS policy.
//  - "built-in" (no keys): the Worker's own R2 binding `MEDIA`. Files go
//    through the studio's address (worker.ts streams them without touching
//    the bytes), so there are no keys, no CORS and one allowed domain.
// Both use the same multipart flow, so the phone app and studio.py don't care.
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { db } from "./db";
import { sealUntil } from "./auth";
import { stableExpiry } from "./sealCore";
import { bucket, MiB, r2 } from "./r2";

export const direct = () => !!process.env.R2_ACCESS_KEY_ID?.trim();

/** Biggest part the built-in route takes (Workers accept up to 100 MB per request). */
export const BUILT_IN_PART_MAX = 64 * MiB;

function media(): any {
  const b = (getCloudflareContext().env as any).MEDIA;
  if (!b) throw new Error("Storage isn't connected: the Worker needs an R2 bucket binding named MEDIA (or R2 API keys)");
  return b;
}

export async function startUpload(key: string, contentType: string): Promise<string> {
  if (direct()) {
    const { CreateMultipartUploadCommand } = await import("@aws-sdk/client-s3");
    const out = await r2().send(new CreateMultipartUploadCommand({ Bucket: bucket(), Key: key, ContentType: contentType }));
    return out.UploadId!;
  }
  const up = await media().createMultipartUpload(key, { httpMetadata: { contentType } });
  return up.uploadId;
}

export async function partUrls(key: string, uploadId: string, nums: number[], origin: string): Promise<Record<number, string>> {
  const urls: Record<number, string> = {};
  if (direct()) {
    const { UploadPartCommand } = await import("@aws-sdk/client-s3");
    const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
    for (const n of nums) {
      urls[n] = await getSignedUrl(r2(), new UploadPartCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, PartNumber: Number(n) }), { expiresIn: 6 * 3600 });
    }
    return urls;
  }
  const t = await sealUntil("part", { key, u: uploadId }, Date.now() + 6 * 3600_000);
  for (const n of nums) urls[n] = `${origin}/media-part?n=${Number(n)}&t=${t}`;
  return urls;
}

export type Part = { PartNumber: number; ETag: string; Size: number };

/** Parts already uploaded (to resume). Throws if the upload is unknown. */
export async function listParts(key: string, uploadId: string): Promise<Part[]> {
  if (direct()) {
    const { ListPartsCommand } = await import("@aws-sdk/client-s3");
    const parts: Part[] = [];
    let marker: string | undefined;
    for (;;) {
      const out = await r2().send(new ListPartsCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, PartNumberMarker: marker }));
      for (const p of out.Parts || []) parts.push({ PartNumber: p.PartNumber!, ETag: p.ETag!, Size: p.Size! });
      if (!out.IsTruncated) break;
      marker = out.NextPartNumberMarker;
    }
    return parts;
  }
  // R2's binding can't list parts, so worker.ts notes each one as it lands.
  const d = await db();
  const { results } = await d.prepare(`SELECT part, etag, size FROM upload_parts WHERE upload_id = ? AND key = ? ORDER BY part`).bind(uploadId, key).all<any>();
  return results.map((r: any) => ({ PartNumber: r.part, ETag: r.etag, Size: r.size }));
}

export async function completeUpload(key: string, uploadId: string, parts: { PartNumber: number; ETag: string }[]): Promise<void> {
  const sorted = parts.map((p) => ({ PartNumber: Number(p.PartNumber), ETag: String(p.ETag) })).sort((a, b) => a.PartNumber - b.PartNumber);
  if (direct()) {
    const { CompleteMultipartUploadCommand } = await import("@aws-sdk/client-s3");
    await r2().send(new CompleteMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, MultipartUpload: { Parts: sorted } }));
    return;
  }
  await media().resumeMultipartUpload(key, uploadId).complete(sorted.map((p) => ({ partNumber: p.PartNumber, etag: p.ETag })));
  await forgetParts(uploadId);
}

export async function abortUpload(key: string, uploadId: string): Promise<void> {
  if (direct()) {
    const { AbortMultipartUploadCommand } = await import("@aws-sdk/client-s3");
    await r2().send(new AbortMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId })).catch(() => {});
    return;
  }
  await media().resumeMultipartUpload(key, uploadId).abort().catch(() => {});
  await forgetParts(uploadId);
}

async function forgetParts(uploadId: string) {
  const d = await db();
  await d.prepare(`DELETE FROM upload_parts WHERE upload_id = ?`).bind(uploadId).run().catch(() => {});
}

/**
 * A temporary link to read a file (about 12 hours). Built-in links start with
 * "/" unless an origin is given; browsers are fine with that, Claude needs the
 * full address.
 */
export async function fileUrl(key: string, opts: { downloadName?: string; origin?: string } = {}): Promise<string> {
  if (direct()) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
    const name = opts.downloadName?.replace(/"/g, "");
    return getSignedUrl(r2(), new GetObjectCommand({
      Bucket: bucket(), Key: key, ResponseContentDisposition: name ? `attachment; filename="${name}"` : undefined,
    }), { expiresIn: 12 * 3600 });
  }
  const t = await sealUntil("get", opts.downloadName ? { key, dl: opts.downloadName } : { key }, stableExpiry(12));
  const base = key.split("/").pop() || "file";
  return `${opts.origin || ""}/media/${encodeURIComponent(base)}?t=${t}`;
}

export type Stored = { key: string; size: number; modified: string };

export async function listFiles(prefix: string, max = 20000): Promise<Stored[]> {
  const out: Stored[] = [];
  if (direct()) {
    const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    let token: string | undefined;
    do {
      const r = await r2().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents || []) out.push({ key: o.Key!, size: o.Size || 0, modified: (o.LastModified || new Date()).toISOString() });
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token && out.length < max);
    return out;
  }
  let cursor: string | undefined;
  do {
    const r = await media().list({ prefix, cursor, limit: 1000 });
    for (const o of r.objects) out.push({ key: o.key, size: o.size, modified: new Date(o.uploaded).toISOString() });
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor && out.length < max);
  return out;
}

/** Size of a stored file, or null if it isn't there. */
export async function fileSize(key: string): Promise<number | null> {
  if (direct()) {
    const { HeadObjectCommand } = await import("@aws-sdk/client-s3");
    try { return (await r2().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }))).ContentLength || 0; }
    catch { return null; }
  }
  const h = await media().head(key);
  return h ? h.size : null;
}

export async function deleteFile(key: string): Promise<void> {
  if (direct()) {
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await r2().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
    return;
  }
  await media().delete(key);
}
