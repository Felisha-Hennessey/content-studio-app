import { signedIn } from "@/lib/auth";
import { activate, licenseInfo } from "@/lib/license";
import { guard } from "@/lib/r2";

// The license gate lets these through for the signed-in owner.
async function handleGET(req: Request) {
  if ((await signedIn(req)) !== "owner") return Response.json({ error: "Not signed in" }, { status: 401 });
  return Response.json(await licenseInfo());
}

async function handlePOST(req: Request) {
  if ((await signedIn(req)) !== "owner") return Response.json({ error: "Not signed in" }, { status: 401 });
  const { code } = await req.json().catch(() => ({}));
  const r = await activate(String(code || ""));
  return Response.json(r, { status: r.ok ? 200 : 400 });
}

export const GET = guard(handleGET);
export const POST = guard(handlePOST);
