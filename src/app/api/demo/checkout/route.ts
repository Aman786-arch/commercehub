import { proxyDemo } from "@/lib/demo/proxy";
export function GET(request: Request) { return proxyDemo(request, "/checkout"); }
export function POST(request: Request) { return proxyDemo(request, "/checkout"); }
