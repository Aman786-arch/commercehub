import { proxyDemo } from "@/lib/demo/proxy";
export function GET(request: Request) { return proxyDemo(request, "/cart"); }
export function POST(request: Request) { return proxyDemo(request, "/cart"); }
