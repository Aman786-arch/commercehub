import { betterAuth, type BetterAuthOptions } from "better-auth";
import { hash, verify } from "@node-rs/argon2";
import { emailOTP } from "better-auth/plugins/email-otp";
import { createHmac, randomInt } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { AuthEnvironment } from "./policy";
import type { DeliverVerificationEmail } from "./email";

export type Consume = (key: string, rule: { window: number; max: number }) => Promise<{ allowed: boolean; retryAfter: number | null }>;

export function createCustomerAuth(config: AuthEnvironment, database: BetterAuthOptions["database"], consume: Consume, deliver: DeliverVerificationEmail, scheduleSignupDelivery?: (task: () => Promise<void>) => void) {
  // Better Auth deliberately catches mail callback errors. Keep per-request
  // delivery status so authenticated resend does not falsely report success.
  const deliveryState = new AsyncLocalStorage<{ failed: boolean }>();
  const auth = betterAuth({
    appName: "CommerceHub",
    baseURL: config.origin,
    secret: config.secret,
    database,
    trustedOrigins: [config.origin],
    hooks: { before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-in/email-otp") {
        const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
        const existing = await ctx.context.internalAdapter.findUserByEmail(email);
        // The plugin otherwise promotes unverified users and revokes their credentials.
        // Guard before OTP consumption/session creation, including internal API calls.
        if (!existing?.user.emailVerified) throw new APIError("UNAUTHORIZED", { message: "Invalid or expired sign-in code." });
      }
    }) },
    databaseHooks: { session: { create: { before: async (session, ctx) => {
      // The installed OTP endpoint ignores rememberMe; keep password-login's
      // existing 24-hour lifetime for this new method too.
      if (ctx?.path === "/sign-in/email-otp") return { data: { ...session, expiresAt: new Date(Date.now() + 86_400_000) } };
    } } } },
    emailAndPassword: {
      enabled: true, minPasswordLength: 15, maxPasswordLength: 128,
      autoSignIn: false,
      password: {
        // Native enum value 2 is Argon2id; avoid ambient const-enum access under isolatedModules.
        hash: (password) => hash(password, { algorithm: 2, memoryCost: 65536, timeCost: 3, parallelism: 1, outputLen: 32 }),
        verify: ({ hash: encoded, password }) => verify(encoded, password),
      },
      requireEmailVerification: false, // Preserve existing password-login policy.
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: false,
      // Called for a newly created user, not the synthetic duplicate response.
      sendVerificationEmail: async ({ user }) => {
        const task = async () => {
          try { await issue(user.email); } catch {
            console.error("Registration verification email delivery failed; authenticated resend is available.");
          }
        };
        // Avoid exposing account existence through SMTP latency. Next.js after()
        // keeps this work alive beyond the generic registration response.
        if (scheduleSignupDelivery) scheduleSignupDelivery(task); else await task();
      },
    },
    plugins: [emailOTP({
      otpLength: 6, expiresIn: 300, allowedAttempts: 5,
      disableSignUp: true, sendVerificationOnSignUp: false,
      resendStrategy: "rotate",
      rateLimit: { window: 60, max: 30 },
      generateOTP: () => randomInt(0, 1_000_000).toString().padStart(6, "0"),
      storeOTP: { hash: async (otp) => createHmac("sha256", config.secret).update(`commercehub:email-verification:${otp}`).digest("hex") },
      sendVerificationOTP: async ({ email, otp, type }) => {
        if (type !== "email-verification" && type !== "sign-in") throw new Error("Unsupported email purpose.");
        try { await deliver({ to: email, code: otp, purpose: type === "sign-in" ? "sign-in" : "verification" }); } catch {
          const state = deliveryState.getStore();
          if (state) state.failed = true;
          throw new Error("Verification email delivery failed.");
        }
      },
    })],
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
  async function issue(email: string): Promise<{ allowed: boolean; retryAfter: number | null }> {
    const cooldown = await consume(`otp:send:cooldown:${email}`, { window: 60, max: 1 });
    if (!cooldown.allowed) return cooldown;
    const hourly = await consume(`otp:send:hour:${email}`, { window: 3600, max: 5 });
    if (!hourly.allowed) return hourly;
    return deliveryState.run({ failed: false }, async () => {
      await auth.api.sendVerificationOTP({ body: { email, type: "email-verification" } });
      if (deliveryState.getStore()?.failed) throw new Error("Verification email delivery unavailable.");
      return { allowed: true, retryAfter: null };
    });
  }
  async function canSignInWithCode(email: string) {
    const context = await auth.$context;
    return !!(await context.internalAdapter.findUserByEmail(email))?.user.emailVerified;
  }
  async function requestSignInCode(email: string) {
    // These address budgets apply even when no eligible account exists.
    const cooldown = await consume(`login-otp:send:cooldown:${email}`, { window: 60, max: 1 });
    if (!cooldown.allowed) return cooldown;
    const hourly = await consume(`login-otp:send:hour:${email}`, { window: 3600, max: 5 });
    if (!hourly.allowed) return hourly;
    const task = async () => {
      try {
        if (await canSignInWithCode(email)) await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
      } catch { /* Never reveal account existence or delivery status through this public flow. */ }
    };
    // Runtime uses Next.js after(): identical response path for known/unknown addresses.
    if (scheduleSignupDelivery) scheduleSignupDelivery(task); else await task();
    return { allowed: true, retryAfter: null };
  }
  return Object.assign(auth, { requestEmailVerification: (email: string) => issue(email), requestSignInCode, canSignInWithCode });
}
