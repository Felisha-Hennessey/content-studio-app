import { S3Client } from "@aws-sdk/client-s3";

let client: S3Client | null = null;

/** Accepts the bare account ID or the whole https://<id>.r2.cloudflarestorage.com address. */
function accountId(): string {
  const raw = env("R2_ACCOUNT_ID");
  const m = raw.match(/[0-9a-f]{32}/i);
  return m ? m[0] : raw;
}

export function env(name: string): string {
  // Trim: values pasted from the dashboard often carry a stray space or newline.
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing setting ${name}`);
  return v;
}

export function r2(): S3Client {
  if (!client) {
    // R2 keys have fixed lengths; catch the usual mix-up (pasting the
    // "Token value" instead of the Secret Access Key) with a clear message.
    const id = env("R2_ACCESS_KEY_ID"), secret = env("R2_SECRET_ACCESS_KEY");
    if (id.length !== 32) throw new Error(`R2_ACCESS_KEY_ID should be 32 characters, but the saved one is ${id.length}`);
    if (secret.length !== 64) throw new Error(`R2_SECRET_ACCESS_KEY should be 64 characters, but the saved one is ${secret.length}. Use the "Secret Access Key", not the "Token value"`);
    client = new S3Client({
      region: "auto",
      // R2_ENDPOINT lets local tests point at a fake S3 server.
      endpoint:
        process.env.R2_ENDPOINT ||
        `https://${accountId()}.r2.cloudflarestorage.com`,
      forcePathStyle: !!process.env.R2_ENDPOINT,
      credentials: {
        accessKeyId: env("R2_ACCESS_KEY_ID"),
        secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
      },
      // Newer SDKs add checksum headers by default; R2 presigned part uploads
      // from phones and curl must not need them.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }
  return client;
}

export const bucket = () => env("R2_BUCKET");

export const MiB = 1024 * 1024;

/** Pick a part size that keeps us under R2's 10,000-part limit. */
export function choosePartSize(size: number, requested?: number, max = 1024 * MiB): number {
  let part = requested && requested >= 5 * MiB && requested <= max ? requested : Math.min(16 * MiB, max);
  const minForCount = Math.ceil(size / 9000);
  if (part < minForCount) part = Math.ceil(minForCount / MiB) * MiB;
  return part;
}

/** Wrap a route so failures come back as readable JSON instead of a blank 500. */
export function guard(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    try {
      return await fn(req);
    } catch (e: any) {
      const name = e?.name || e?.Code || "Error";
      const msg = String(e?.message || e).slice(0, 300);
      console.error("route failed", name, msg);
      return Response.json({ error: `${name}: ${msg}` }, { status: 500 });
    }
  };
}

/** Temporary read link (12 hours), whichever way storage is set up. */
export async function signGet(key: string, downloadName?: string): Promise<string> {
  const { fileUrl } = await import("./store");
  return fileUrl(key, { downloadName });
}
