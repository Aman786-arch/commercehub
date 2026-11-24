import { ownerTestHandler } from "@/lib/payments/owner-test-http";
type Context = { params: Promise<{ action: string }> };
export async function GET(request: Request, context: Context) { return ownerTestHandler(request, (await context.params).action); }
export async function POST(request: Request, context: Context) { return ownerTestHandler(request, (await context.params).action); }
