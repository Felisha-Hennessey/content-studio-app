// The Claude connector: a remote MCP server (Streamable HTTP, JSON responses, no
// sessions). Add <site>/mcp as a custom connector in Claude; Claude signs in
// through /oauth/authorize with the studio password.
import { checkAccess } from "@/lib/oauth";
import { licensed } from "@/lib/license";
import { isUserError, prepareTools, SERVER_INSTRUCTIONS, TOOLS } from "@/lib/mcpTools";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

function unauthorized(origin: string, invalid: boolean) {
  const meta = `${origin}/.well-known/oauth-protected-resource`;
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Sign in to Content Studio first" } },
    { status: 401, headers: { "WWW-Authenticate": `Bearer resource_metadata="${meta}"${invalid ? ', error="invalid_token"' : ""}, scope="studio"` } },
  );
}

type Msg = { jsonrpc: string; id?: string | number | null; method?: string; params?: any };

async function handle(m: Msg, origin: string): Promise<object | null> {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id ?? null, error: { code, message } });
  if (m.id === undefined || m.id === null) return null; // notification: nothing to send back
  switch (m.method) {
    case "initialize": {
      const asked = m.params?.protocolVersion;
      return reply({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "content-studio", title: "Content Studio", version: "1.0.0" },
        instructions: SERVER_INSTRUCTIONS,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === m.params?.name);
      if (!tool) return fail(-32602, `Unknown tool ${m.params?.name}`);
      try {
        await prepareTools();
        const out = await tool.run(m.params?.arguments || {}, { origin });
        return reply({ content: [{ type: "text", text: JSON.stringify(out, null, 1) }], structuredContent: out });
      } catch (e: any) {
        console.error("mcp tool failed", tool.name, e?.message);
        const msg = isUserError(e) ? e.message : `The studio hit an error: ${String(e?.message || e).slice(0, 300)}`;
        return reply({ content: [{ type: "text", text: msg }], isError: true });
      }
    }
    case "resources/list":
      return reply({ resources: [] });
    case "prompts/list":
      return reply({ prompts: [] });
    default:
      return fail(-32601, `Method not found: ${m.method}`);
  }
}

export async function POST(req: Request) {
  const origin = new URL(req.url).origin;
  const auth = req.headers.get("authorization");
  if (!(await checkAccess(req))) return unauthorized(origin, !!auth);
  if (!(await licensed())) {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "This studio isn't activated yet. Open it in a browser and enter your license code." } }, { status: 403 });
  }
  let body: Msg | Msg[];
  try { body = await req.json(); }
  catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 }); }
  const list = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(list.map((m) => handle(m, origin)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? out : out[0]);
}

// No server-to-client stream: answer GET with 405 as the spec allows.
export function GET() {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}

export function DELETE() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
