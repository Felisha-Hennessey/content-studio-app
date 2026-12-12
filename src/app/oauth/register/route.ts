import { redirectAllowed } from "@/lib/oauth";

// Dynamic Client Registration (RFC 7591). Nothing is stored: who may sign in is
// decided by the redirect address (Claude only) and the studio password.
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const uris: unknown = b?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || !uris.every((u) => typeof u === "string" && redirectAllowed(u)))
    return Response.json({ error: "invalid_redirect_uri", error_description: "Only Claude can connect to this studio" }, { status: 400 });
  return Response.json(
    {
      client_id: `cs-${crypto.randomUUID()}`,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: typeof b.client_name === "string" ? b.client_name.slice(0, 100) : "Claude",
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
