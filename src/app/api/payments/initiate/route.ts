import { paymentHandler } from "@/lib/payments/server";

export async function POST(request: Request) {
  return paymentHandler(request, "initiate");
}
