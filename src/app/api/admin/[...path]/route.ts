import { adminHandler } from "@/lib/admin/server";
type Context = { params: Promise<{ path: string[] }> };
export async function GET(request: Request, context: Context) { return adminHandler(request, (await context.params).path); }
export async function POST(request: Request, context: Context) { return adminHandler(request, (await context.params).path); }
export async function PATCH(request: Request, context: Context) { return adminHandler(request, (await context.params).path); }
