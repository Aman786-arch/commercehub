export class AuthConfigurationError extends Error {}

export interface AuthEnvironment {
  origin: string;
  secret: string;
  production: boolean;
  secureCookies: boolean;
  trustedIpHeader?: string;
}

export function authEnvironment(env: NodeJS.ProcessEnv): AuthEnvironment {
  const production = env.NODE_ENV === "production";
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32 || /[<>]/.test(secret) || /^(change|replace|example|placeholder)/i.test(secret)) {
    throw new AuthConfigurationError("Authentication needs a private, random BETTER_AUTH_SECRET of at least 32 characters.");
  }
  let url: URL;
  try { url = new URL(env.BETTER_AUTH_URL ?? ""); } catch {
    throw new AuthConfigurationError("Configure BETTER_AUTH_URL with the exact application origin.");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      !["https:", "http:"].includes(url.protocol) ||
      (production && url.protocol !== "https:") ||
      (production && (["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(url.hostname) || (url.port && url.port !== "443"))) ||
      (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new AuthConfigurationError("Authentication requires an HTTPS origin; HTTP is allowed only on local development hosts.");
  }
  const trustedIpHeader = env.AUTH_TRUSTED_IP_HEADER?.toLowerCase();
  if (trustedIpHeader && !/^[a-z][a-z0-9-]{0,63}$/.test(trustedIpHeader)) {
    throw new AuthConfigurationError("Invalid trusted proxy header configuration.");
  }
  return { origin: url.origin, secret, production, secureCookies: production || url.protocol === "https:", trustedIpHeader };
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email)) return null;
  const [local, domain] = email.split("@");
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..") || domain.split(".").some((label) => label.length > 63)) return null;
  return email;
}

export function validPassword(value: unknown): value is string {
  // Long passphrases, no composition rules, truncation or whitespace mutation.
  return typeof value === "string" && [...value].length >= 15 && value.length <= 128 && !value.includes("\0");
}

export function sameOriginMutation(request: Request, origin: string): boolean {
  return request.headers.get("origin") === origin &&
    !["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "") &&
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
}

export type PublicCustomer = { id: string; name: string; email: string; emailVerified: boolean };
export function publicCustomer(user: PublicCustomer): PublicCustomer {
  return { id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified };
}
