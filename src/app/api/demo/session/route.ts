import { proxyDemo } from "@/lib/demo/proxy";
export function GET(request: Request) { return proxyDemo(request, "/session"); }
export function POST(request: Request) { return proxyDemo(request, "/session"); }
export function DELETE(request: Request) { return proxyDemo(request, "/session"); }
