import { handleCustomerAuth } from "@/lib/auth/http";
import { authEnvironment } from "@/lib/auth/policy";
import { consumeAuthLimit, getAuth } from "@/lib/auth/server";

function handle(request: Request) {
  return handleCustomerAuth(request, {
    config: () => authEnvironment(process.env),
    handler: (forwarded) => getAuth().handler(forwarded),
    consume: consumeAuthLimit,
  });
}
export const GET = handle;
export const POST = handle;
