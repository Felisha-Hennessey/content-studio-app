import { guard } from "@/lib/r2";
import { COOKIE } from "@/lib/auth";

async function handlePOST() {
  const res = Response.json({ ok: true });
  res.headers.append("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return res;
}

export const POST = guard(handlePOST);
