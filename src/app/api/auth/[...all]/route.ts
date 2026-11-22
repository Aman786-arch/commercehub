import { handleCustomerAuth } from "@/lib/auth/http";
import { authEnvironment } from "@/lib/auth/policy";
import { consumeAuthLimit, getAuth } from "@/lib/auth/server";
import { currentCustomer } from "@/lib/auth/session";

function handle(request: Request) {
  return handleCustomerAuth(request, {
    config: () => authEnvironment(process.env),
    handler: (forwarded) => getAuth().handler(forwarded),
    consume: consumeAuthLimit,
    customer: (headers) => currentCustomer(headers),
    resend: (email) => getAuth().requestEmailVerification(email),
    requestSignInCode: (email) => getAuth().requestSignInCode(email),
    canSignInWithCode: (email) => getAuth().canSignInWithCode(email),
  });
}
export const GET = handle;
export const POST = handle;
