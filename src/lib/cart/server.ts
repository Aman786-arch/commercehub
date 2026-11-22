import "server-only";
import { authEnvironment, publicCustomer } from "@/lib/auth/policy";
import { consumeAuthLimit, getAuth } from "@/lib/auth/server";
import { handleCart } from "./http";
import { previewGuestCart, prismaCartStore } from "./prisma-store";

export function cartHandler(request: Request) {
  return handleCart(request, { config: () => authEnvironment(process.env), customer: async headers => {
    const session = await getAuth().api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } });
    return session ? { ...publicCustomer(session.user), cartSessionId: session.session.id } : null;
  }, consume: consumeAuthLimit, store: prismaCartStore, preview: previewGuestCart });
}
