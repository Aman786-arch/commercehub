/** Safe in next.config: no secrets returned, no dotenv loading, no database imports. */
export function assertDemoStorefrontScope(env: NodeJS.ProcessEnv) {
  if (Object.keys(env).some(k => env[k] && (/^NEXT_PUBLIC_DEMO_/i.test(k) || /^DEMO_(DATABASE_|SCHEMA_|RAZORPAY_|SESSION_SECRET$|SERVICE_RUNTIME$|SERVICE_ORIGIN$)/i.test(k))))
    throw new Error("Demo backend credentials/configuration forbidden in storefront scope.");
}
