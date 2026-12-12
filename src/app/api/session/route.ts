import { guard } from "@/lib/r2";
import { signedIn } from "@/lib/auth";
import { licensed } from "@/lib/license";

async function handleGET(req: Request) {
  const who = await signedIn(req);
  return Response.json({ who, licensed: who ? await licensed() : undefined });
}

export const GET = guard(handleGET);
