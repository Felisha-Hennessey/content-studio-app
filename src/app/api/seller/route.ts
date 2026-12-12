import { signedIn } from "@/lib/auth";
import { isSellerStudio, makeCode, sellerInfo } from "@/lib/license";
import { guard } from "@/lib/r2";

// The seller's own studio only: license code maker.
async function allowed(req: Request) {
  return isSellerStudio() && (await signedIn(req)) === "owner";
}

async function handleGET(req: Request) {
  if (!(await allowed(req))) return Response.json({ seller: false });
  return Response.json({ seller: true, ...(await sellerInfo()) });
}

async function handlePOST(req: Request) {
  if (!(await allowed(req))) return Response.json({ error: "Not available" }, { status: 403 });
  const { buyer } = await req.json().catch(() => ({}));
  try { return Response.json(await makeCode(String(buyer || ""))); }
  catch (e: any) { return Response.json({ error: e.message }, { status: 400 }); }
}

export const GET = guard(handleGET);
export const POST = guard(handlePOST);
