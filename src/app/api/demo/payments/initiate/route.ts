import { proxyDemo } from "@/lib/demo/proxy";
export function POST(request: Request) { return proxyDemo(request, "/payments/initiate"); }
