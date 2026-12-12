import { guard } from "@/lib/r2";
import { deny, makeTicket, whoIs } from "@/lib/auth";

// Owner only: make a pass that lets a Claude chat upload/download for 24 hours.
async function handlePOST(req: Request) {
  if ((await whoIs(req)) !== "owner") return deny();
  return Response.json({ ticket: await makeTicket(24), origin: new URL(req.url).origin });
}

export const POST = guard(handlePOST);
