import "server-only";
import { headers } from "next/headers";
import { getAuth } from "./server";
import { readCustomer } from "./access";

/** Authorize every protected server read; never trust client-supplied user IDs. */
export async function currentCustomer(requestHeaders?: Headers) {
  const request = requestHeaders ?? await headers();
  return readCustomer(() => getAuth().api.getSession({
    headers: request,
    query: { disableCookieCache: true, disableRefresh: true },
  }));
}
