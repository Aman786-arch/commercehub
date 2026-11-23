import { proxyDemo } from "@/lib/demo/proxy";
export async function GET(request: Request, context: {
    params: Promise<{
        id: string;
    }>;
}) { const { id } = await context.params; return proxyDemo(request, "/orders/" + id); }
export async function POST(request: Request, context: {
    params: Promise<{
        id: string;
    }>;
}) { const { id } = await context.params; return proxyDemo(request, "/orders/" + id); }
