import { betterAuth, type BetterAuthOptions } from "better-auth";
import { hash, verify } from "@node-rs/argon2";
import type { AuthEnvironment } from "./policy";

export type Consume = (key: string, rule: { window: number; max: number }) => Promise<{ allowed: boolean; retryAfter: number | null }>;

export function createCustomerAuth(config: AuthEnvironment, database: BetterAuthOptions["database"], consume: Consume) {
  return betterAuth({
    appName: "CommerceHub",
    baseURL: config.origin,
    secret: config.secret,
    database,
    trustedOrigins: [config.origin],
    emailAndPassword: {
      enabled: true, minPasswordLength: 15, maxPasswordLength: 128,
      autoSignIn: false,
      password: {
        // Native enum value 2 is Argon2id; avoid ambient const-enum access under isolatedModules.
        hash: (password) => hash(password, { algorithm: 2, memoryCost: 65536, timeCost: 3, parallelism: 1, outputLen: 32 }),
        verify: ({ hash: encoded, password }) => verify(encoded, password),
      },
      requireEmailVerification: false, // Delivery is deliberately a separate phase.
      revokeSessionsOnPasswordReset: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    account: { accountLinking: { enabled: false } },
    advanced: {
      database: { generateId: "uuid" },
      useSecureCookies: config.secureCookies,
      ipAddress: { ipAddressHeaders: config.trustedIpHeader ? [config.trustedIpHeader] : [] },
      cookies: { session_token: {
        // Better Auth automatically adds __Secure- when secure cookies are enabled.
        name: "commercehub.session",
        attributes: { httpOnly: true, secure: config.secureCookies, sameSite: "lax", path: "/" },
      } },
      defaultCookieAttributes: { httpOnly: true, secure: config.secureCookies, sameSite: "lax", path: "/" },
    },
    rateLimit: {
      enabled: true,
      window: 60, max: 120,
      customRules: { "/sign-in/email": { window: 60, max: 20 }, "/sign-up/email": { window: 60, max: 10 } },
      customStorage: { consume },
    },
    logger: { disabled: true },
  });
}
