import { currentCustomer } from "@/lib/auth/session";
import { accountResponse } from "@/lib/auth/access";

export async function GET(request: Request) {
  return accountResponse(() => currentCustomer(request.headers));
}
