import { defineCloudflareConfig } from "@opennextjs/cloudflare";

const config = defineCloudflareConfig();

// `npm run build` runs the full Cloudflare build (see package.json), so the
// inner Next.js build must call next directly to avoid a loop.
export default { ...config, buildCommand: "npx next build" };
