import { resourceMetadata } from "@/lib/oauth";

// Served at /.well-known/oauth-protected-resource (see next.config.ts rewrites).
export function GET(req: Request) {
  return Response.json(resourceMetadata(new URL(req.url).origin), { headers: { "Access-Control-Allow-Origin": "*" } });
}
