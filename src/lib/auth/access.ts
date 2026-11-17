import { publicCustomer, type PublicCustomer } from "./policy";

export async function readCustomer(
  getSession: () => Promise<{ user: PublicCustomer } | null>,
): Promise<PublicCustomer | null> {
  const session = await getSession();
  return session?.user ? publicCustomer(session.user) : null;
}

export async function accountResponse(read: () => Promise<PublicCustomer | null>): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };
  try {
    const user = await read();
    return Response.json(user ? { user: publicCustomer(user) } : { error: "Sign in required." }, { status: user ? 200 : 401, headers });
  } catch {
    return Response.json({ error: "Account access is temporarily unavailable." }, { status: 503, headers });
  }
}
