import { getCloudflareContext } from "@opennextjs/cloudflare";
import { deny, whoIs } from "@/lib/auth";
import { guard } from "@/lib/r2";

// Voice notes: the phone records, cuts the audio into short WAV pieces and sends them here one at a
// time as base64 (so this Worker does almost no work). Cloudflare Workers AI (Whisper) turns each
// piece into text. Needs the `ai` binding in wrangler.jsonc; no account keys.
const MODEL = "@cf/openai/whisper-large-v3-turbo";
const MAX_B64 = 4_000_000; // ~3 MB of audio, about 90 seconds of 16 kHz WAV

async function handlePOST(req: Request) {
  if (!(await whoIs(req))) return deny();
  const { audio } = (await req.json().catch(() => ({}))) as { audio?: unknown };
  if (typeof audio !== "string" || !audio) return Response.json({ error: "No audio received" }, { status: 400 });
  if (audio.length > MAX_B64) return Response.json({ error: "That piece of audio is too long" }, { status: 413 });
  const ai = ((await getCloudflareContext({ async: true })).env as any).AI;
  if (!ai) return Response.json({ error: "Voice notes aren't switched on for this studio yet (no AI binding)" }, { status: 503 });
  try {
    const r = await ai.run(MODEL, { audio });
    return Response.json({ text: String(r?.text || "").trim() });
  } catch (e: any) {
    return Response.json({ error: `Couldn't turn the recording into text: ${e?.message || e}` }, { status: 502 });
  }
}

export const POST = guard(handlePOST);
