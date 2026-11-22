import "server-only";
import { authEnvironment, publicCustomer } from "@/lib/auth/policy";
import { consumeAuthLimit, getAuth } from "@/lib/auth/server";
import { handleOrders } from "./http";
import { prismaOrderStore } from "./prisma-store";

export function orderHandler(request: Request) {
  return handleOrders(request, { config: () => authEnvironment(process.env), store: prismaOrderStore, consume: consumeAuthLimit, customer: async headers => {
    const session = await getAuth().api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } });
    return session ? { ...publicCustomer(session.user), sessionId: session.session.id } : null;
  } });
}
