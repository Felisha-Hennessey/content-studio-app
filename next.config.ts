import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  // Claude's connector sign-in looks for these standard addresses.
  async rewrites() {
    return [
      { source: "/.well-known/oauth-protected-resource", destination: "/api/oauth/protected-resource" },
      { source: "/.well-known/oauth-protected-resource/:path*", destination: "/api/oauth/protected-resource" },
      { source: "/.well-known/oauth-authorization-server", destination: "/api/oauth/authorization-server" },
      { source: "/.well-known/oauth-authorization-server/:path*", destination: "/api/oauth/authorization-server" },
    ];
  },
};

export default nextConfig;

// Lets `next dev` use a local copy of the Cloudflare bindings (the D1 database).
// Remote bindings stay off so dev works without a Cloudflare login; the AI binding (voice notes)
// then only works after deploy. Set CF_REMOTE_BINDINGS=1 to use the real one while developing.
initOpenNextCloudflareForDev({ remoteBindings: !!process.env.CF_REMOTE_BINDINGS });
