import type { NextConfig } from "next";
import { assertCanonicalProductionOrigin, assertVercelEnvironment, publicDeployment, liveCheckoutEnabled } from "./src/lib/deployment-policy";
import { authEnvironment } from "./src/lib/auth/policy";
import { createVerificationEmailTransport } from "./src/lib/auth/email";
import { assertDemoStorefrontScope } from "./src/lib/demo/storefront-scope";

assertDemoStorefrontScope(process.env);

if (process.env.VERCEL === "1") {
  assertVercelEnvironment(process.env);
  assertCanonicalProductionOrigin(authEnvironment({ ...process.env, NODE_ENV: "production" }).origin);
  // Validate SMTP without connecting or sending a message.
  createVerificationEmailTransport({ ...process.env, NODE_ENV: "production" });
}

const nextConfig: NextConfig = {
  /* config options here */
  env: publicDeployment(process.env) ? { NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: liveCheckoutEnabled(process.env) ? "true" : "false" } : {},
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
