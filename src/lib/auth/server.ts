import "server-only";
import { createHmac } from "node:crypto";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { getPrisma } from "../prisma";
import { authEnvironment } from "./policy";
import { createCustomerAuth, type Consume } from "./factory";
import { createVerificationEmailTransport } from "./email";
import { after } from "next/server";

let auth: ReturnType<typeof createCustomerAuth> | undefined;

export const consumeAuthLimit: Consume = async (key, { window, max }) => {
  const { secret } = authEnvironment(process.env);
  const digest = createHmac("sha256", secret).update(key).digest("hex");
  const [result] = await getPrisma().$queryRaw<{ count: number; retryAfter: number }[]>`
    INSERT INTO "AuthThrottle" ("key", "count", "resetAt")
    VALUES (${digest}, 1, NOW() + ${window} * INTERVAL '1 second')
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "AuthThrottle"."resetAt" <= NOW() THEN 1 ELSE LEAST("AuthThrottle"."count" + 1, ${max + 1}) END,
      "resetAt" = CASE WHEN "AuthThrottle"."resetAt" <= NOW() THEN NOW() + ${window} * INTERVAL '1 second' ELSE "AuthThrottle"."resetAt" END
    RETURNING "count", GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("resetAt" - NOW()))))::integer AS "retryAfter"
  `;
  return { allowed: result.count <= max, retryAfter: result.count <= max ? null : result.retryAfter };
};

export function getAuth() {
  if (!auth) {
    const config = authEnvironment(process.env);
    auth = createCustomerAuth(config, prismaAdapter(getPrisma(), { provider: "postgresql", transaction: true }), consumeAuthLimit,
      // Resolve email settings only when delivering; login/logout need no mail service.
      (message) => createVerificationEmailTransport(process.env)(message),
      (task) => after(task));
  }
  return auth;
}
