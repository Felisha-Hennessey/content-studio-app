import { serverMetadata } from "@/lib/oauth";

// Served at /.well-known/oauth-authorization-server (see next.config.ts rewrites).
export function GET(req: Request) {
  return Response.json(serverMetadata(new URL(req.url).origin), { headers: { "Access-Control-Allow-Origin": "*" } });
}
