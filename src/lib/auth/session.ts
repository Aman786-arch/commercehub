import "server-only";
import { headers } from "next/headers";
import { getAuth } from "./server";
import { readCustomer } from "./access";
import { publicCustomer } from "./policy";
import type { CustomerSession } from "./navigation";

export async function currentCustomerSession(): Promise<CustomerSession> {
  const session = await getAuth().api.getSession({ headers: await headers(), query: { disableCookieCache: true, disableRefresh: true } });
  return session ? { user: publicCustomer(session.user), sessionId: session.session.id, expiresAt: session.session.expiresAt.toISOString() } : null;
}

/** Authorize every protected server read; never trust client-supplied user IDs. */
export async function currentCustomer(requestHeaders?: Headers) {
  const request = requestHeaders ?? await headers();
  return readCustomer(() => getAuth().api.getSession({
    headers: request,
    query: { disableCookieCache: true, disableRefresh: true },
  }));
}
