import type { PublicCustomer } from "./policy";

/** Public metadata only: the session identifier is never a bearer credential. */
export type CustomerSession = { user: PublicCustomer; sessionId: string; expiresAt: string } | null;
export type AuthCompletion = "register" | "login" | "verify" | "logout";
export const registrationConfirmation = "Registration complete. If this email can be registered, your account is ready. Please sign in.";
export function authDestination(kind: AuthCompletion) {
  return kind === "register" || kind === "logout" ? "/login" : "/";
}
export function showVerification(session: CustomerSession, dismissed: string | null, now?: number) {
  return !!session && !session.user.emailVerified && session.sessionId !== dismissed && Date.parse(session.expiresAt) > (now ?? Date.now());
}
export function authPageDestination(session: CustomerSession, now = Date.now()) {
  return session && Date.parse(session.expiresAt) > now ? "/" : null;
}
